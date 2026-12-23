import { useRef, useState, useCallback, useEffect, useMemo } from 'react';
import { TransformWrapper, TransformComponent, useControls } from 'react-zoom-pan-pinch';
import type {
  AreaSelectionMode,
  CleaningSelectionMode,
  Spot,
  Zone,
  RoomViewMode,
  VacuumPosition,
} from '@/types/homeassistant';
import { useTranslation, type MapGeometry } from '@/hooks';
import { useHass, useMachineState, useConfig, useEntity } from '@/contexts';
import { STORAGE_KEY, isRobotBusy, vacuumStorageKey } from '@/constants';
import { layoutMatchesMap, withDrawnOutlines } from '@/home/layout';
import type { PictureOnMap } from '@/home/HomeScene';
import type { MapTransform } from '@/utils/mapTransform';
import { containedRect, type PictureRect } from '@/utils/zoneConverter';
import { RoomSegments } from './RoomSegments';
import { MapControls } from './MapControls';
import { RoomListView } from './RoomListView';
import { ZoneOverlay } from './ZoneOverlay';
import { SpotOverlay } from './SpotOverlay';
import { VacuumPositionMarker } from './VacuumPositionMarker';
import { ChargerMarker } from './ChargerMarker';
import { RoomLabels } from './RoomLabels';
import { HomeMap, type HomeMapHandle } from './HomeMap';

interface VacuumMapProps {
  mapEntityId: string;
  geometry: MapGeometry;
  selectedMode: CleaningSelectionMode;
  areaSelectionMode: AreaSelectionMode;
  selectedRooms: Map<number, string>;
  onRoomToggle: (roomId: number, roomName: string) => void;
  zone: Zone[];
  onZoneChange: (zones: Zone[]) => void;
  spots: Spot[];
  onSpotsChange: (spots: Spot[]) => void;
  onImageDimensionsChange?: (width: number, height: number, imageToken: string) => void;
  onImageError?: (imageToken: string) => void;
  defaultRoomView?: RoomViewMode;
}

function measurePicture(img: HTMLImageElement): PictureRect | null {
  const rect = containedRect(img.offsetWidth, img.offsetHeight, img.naturalWidth, img.naturalHeight);
  return rect && { ...rect, left: img.offsetLeft + rect.left, top: img.offsetTop + rect.top };
}

type HomeView = '2D' | '3D';

const HOME_ZOOM_STEP = 1.3;

function placePicture(transform: MapTransform, width: number, height: number): PictureOnMap {
  return {
    middle: transform.mapToVacuum({ x: width / 2, y: height / 2 }),
    right: transform.mapToVacuum({ x: width, y: height / 2 }),
    top: transform.mapToVacuum({ x: width / 2, y: 0 }),
  };
}

// Separate component to access zoom controls via hook
interface MapControlsWrapperProps {
  showViewToggle: boolean;
  showZoomControls: boolean;
  viewMode: RoomViewMode;
  onViewToggle: () => void;
  isMapLocked: boolean;
  onToggleLock: () => void;
  onResetTransformReady: (resetFn: () => void) => void;
  otherHomeView?: HomeView;
  onHomeViewToggle: () => void;
  /** Set while the tilted home is shown, which has a camera of its own. */
  getTiltedHome?: () => HomeMapHandle | null;
}

function MapControlsWrapper({
  showViewToggle,
  showZoomControls,
  viewMode,
  onViewToggle,
  isMapLocked,
  onToggleLock,
  onResetTransformReady,
  otherHomeView,
  onHomeViewToggle,
  getTiltedHome,
}: MapControlsWrapperProps) {
  const { zoomIn, zoomOut, resetTransform } = useControls();

  // Pass resetTransform to parent via callback in effect
  useEffect(() => {
    onResetTransformReady(resetTransform);
  }, [resetTransform, onResetTransformReady]);

  return (
    <MapControls
      showViewToggle={showViewToggle}
      showZoomControls={showZoomControls}
      viewMode={viewMode}
      onViewToggle={onViewToggle}
      onZoomIn={() => (getTiltedHome ? getTiltedHome()?.zoomBy(HOME_ZOOM_STEP) : zoomIn())}
      onZoomOut={() => (getTiltedHome ? getTiltedHome()?.zoomBy(1 / HOME_ZOOM_STEP) : zoomOut())}
      onZoomReset={() => (getTiltedHome ? getTiltedHome()?.resetView() : resetTransform())}
      isMapLocked={isMapLocked}
      onToggleLock={onToggleLock}
      otherHomeView={otherHomeView}
      onHomeViewToggle={onHomeViewToggle}
    />
  );
}

export function VacuumMap({
  mapEntityId,
  geometry,
  selectedMode,
  areaSelectionMode,
  selectedRooms,
  onRoomToggle,
  zone,
  onZoneChange,
  spots,
  onSpotsChange,
  onImageDimensionsChange,
  onImageError,
  defaultRoomView = 'map',
}: VacuumMapProps) {
  const { t } = useTranslation();
  const hass = useHass();
  const config = useConfig();
  const { phase } = useMachineState();
  const entity = useEntity();
  const roomSelectionEnabled = !isRobotBusy(phase, entity.state);
  const mapEntity = hass.states[mapEntityId];
  const entityPicture = mapEntity?.attributes?.entity_picture;
  const mapUrl = typeof entityPicture === 'string' ? entityPicture : undefined;
  const mapRef = useRef<HTMLDivElement>(null);
  const resetTransformRef = useRef<(() => void) | null>(null);
  const [imageDimensions, setImageDimensions] = useState({ width: 0, height: 0 });
  const [pictureFrame, setPictureFrame] = useState<PictureRect | null>(null);
  const observeImage = useCallback((img: HTMLImageElement | null) => {
    if (!img) return;
    const observer = new ResizeObserver(() => setPictureFrame(measurePicture(img)));
    observer.observe(img);
    return () => observer.disconnect();
  }, []);
  const [roomViewMode, setRoomViewMode] = useState<RoomViewMode>(defaultRoomView);
  const mapLockedKey = vacuumStorageKey(STORAGE_KEY.MAP_LOCKED, config.entity);

  // Map lock state - persisted to localStorage, default: locked (a drawn home starts unlocked, ready to turn)
  const [isMapLocked, setIsMapLocked] = useState(() => {
    try {
      const stored = localStorage.getItem(mapLockedKey);
      return stored === null ? !config.home_3d : stored === 'true';
    } catch {
      // localStorage not available
      return !config.home_3d;
    }
  });

  const homeRef = useRef<HomeMapHandle>(null);
  const homeViewKey = vacuumStorageKey(STORAGE_KEY.HOME_VIEW, config.entity);
  const [preferredHomeView, setPreferredHomeView] = useState<HomeView>(() => {
    try {
      return localStorage.getItem(homeViewKey) === '2D' ? '2D' : '3D';
    } catch {
      // localStorage not available
      return '3D';
    }
  });
  const [canDrawHome, setCanDrawHome] = useState(true);

  const handleHomeViewToggle = () => {
    const nextView = preferredHomeView === '3D' ? '2D' : '3D';
    resetTransformRef.current?.();
    setPreferredHomeView(nextView);
    try {
      localStorage.setItem(homeViewKey, nextView);
    } catch {
      // localStorage not available
    }
  };

  // Callback to receive resetTransform from child component
  const handleResetTransformReady = useCallback((resetFn: () => void) => {
    resetTransformRef.current = resetFn;
  }, []);

  // Handle lock toggle - reset transform when locking
  const handleToggleLock = useCallback(() => {
    const newLocked = !isMapLocked;
    if (newLocked && resetTransformRef.current) {
      resetTransformRef.current();
      homeRef.current?.resetView();
    }
    setIsMapLocked(newLocked);
    try {
      localStorage.setItem(mapLockedKey, String(newLocked));
    } catch {
      // localStorage not available
    }
  }, [isMapLocked, mapLockedKey]);

  // Effective view mode: use user selection only in room mode, otherwise default
  const effectiveRoomViewMode = selectedMode === 'room' ? roomViewMode : defaultRoomView;

  const { rooms: parsedRooms, transform } = geometry;

  // The drawn home replaces the robot's picture only while it still describes the robot's map
  const savedMapId = mapEntity?.attributes?.saved_map_id ?? mapEntity?.attributes?.map_id;
  const layout = useMemo(() => {
    const mapId = typeof savedMapId === 'number' ? savedMapId : null;
    return config.home_3d && canDrawHome && layoutMatchesMap(config.home_3d, parsedRooms, mapId)
      ? config.home_3d
      : undefined;
  }, [config.home_3d, canDrawHome, parsedRooms, savedMapId]);
  const drawnRooms = useMemo(
    () => (layout ? withDrawnOutlines(layout, parsedRooms) : parsedRooms),
    [layout, parsedRooms]
  );

  // Extract vacuum and charger positions from map entity attributes
  const vacuumPosition = mapEntity?.attributes?.vacuum_position as VacuumPosition | undefined;
  const chargerPosition = mapEntity?.attributes?.charger_position as VacuumPosition | undefined;

  // Determine if vacuum is currently cleaning (not docked)
  const isCleaning = phase === 'cleaning';

  const overlays = config.map_overlays ?? [];
  const hasDimensions = imageDimensions.width > 0 && imageDimensions.height > 0;

  // Zones and spots are drawn on the flat picture, so that mode always uses the flat view
  const canShowFlatHome = layout !== undefined && hasDimensions && pictureFrame !== null && transform !== null;
  const showTiltedHome = layout !== undefined && selectedMode !== 'zone' && preferredHomeView === '3D';
  const showFlatHome = canShowFlatHome && !showTiltedHome;
  const isHomeShown = showTiltedHome || showFlatHome;
  const homeProps = layout && {
    ref: homeRef,
    layout,
    mapEntity,
    vacuumEntityId: config.entity,
    rooms: parsedRooms,
    selectedRooms: selectedMode === 'room' ? [...selectedRooms.keys()] : [],
    isLocked: isMapLocked,
    isRunning: isRobotBusy(phase, entity.state),
    cleaningTime: entity.attributes.cleaning_time ?? 0,
    labelScale: config.room_label_scale,
    onRoomTap: (roomId: number) => {
      const room = parsedRooms.find(({ id }) => id === roomId);
      if (room && selectedMode === 'room' && roomSelectionEnabled) onRoomToggle(room.id, room.name);
    },
    onUnavailable: () => setCanDrawHome(false),
  };

  const showVacuumMarker = !isHomeShown && overlays.includes('vacuum') && vacuumPosition && hasDimensions && transform;
  const showChargerMarker =
    !isHomeShown && overlays.includes('charger') && chargerPosition && hasDimensions && transform;
  const showRoomLabels = !isHomeShown && overlays.includes('room_labels') && hasDimensions && transform;

  const handleImageLoad = useCallback(
    (e: React.SyntheticEvent<HTMLImageElement>) => {
      const img = e.currentTarget;
      if (!mapUrl || !img.naturalWidth || !img.naturalHeight) return;
      setImageDimensions({ width: img.naturalWidth, height: img.naturalHeight });
      setPictureFrame(measurePicture(img));
      onImageDimensionsChange?.(img.naturalWidth, img.naturalHeight, mapUrl);
    },
    [mapUrl, onImageDimensionsChange]
  );

  const handleImageError = useCallback(() => {
    if (mapUrl) onImageError?.(mapUrl);
  }, [mapUrl, onImageError]);

  // Determine if panning should be enabled (disabled when locked or in zone mode for zone creation)
  const isPanningEnabled = !isMapLocked && selectedMode !== 'zone';

  // Determine map container class
  const mapClassName = `vacuum-map${isMapLocked ? ' vacuum-map--locked' : ''}${isHomeShown ? ' vacuum-map--home' : ''}`;

  return (
    <div className={mapClassName} ref={mapRef}>
      {mapEntity && mapUrl ? (
        <TransformWrapper
          initialScale={1}
          minScale={0.5}
          maxScale={4}
          centerOnInit={true}
          centerZoomedOut={false}
          limitToBounds={false}
          wheel={{
            step: 0.05,
            disabled: isMapLocked,
          }}
          pinch={{
            step: 0.5,
            disabled: isMapLocked,
          }}
          panning={{
            disabled: !isPanningEnabled,
            velocityDisabled: true,
          }}
          doubleClick={{ disabled: true }}
        >
          <MapControlsWrapper
            showViewToggle={selectedMode === 'room'}
            showZoomControls={selectedMode !== 'room' || effectiveRoomViewMode === 'map'}
            viewMode={effectiveRoomViewMode}
            onViewToggle={() => setRoomViewMode((v) => (v === 'map' ? 'list' : 'map'))}
            isMapLocked={isMapLocked}
            onToggleLock={handleToggleLock}
            onResetTransformReady={handleResetTransformReady}
            otherHomeView={layout && selectedMode !== 'zone' ? (preferredHomeView === '3D' ? '2D' : '3D') : undefined}
            onHomeViewToggle={handleHomeViewToggle}
            getTiltedHome={showTiltedHome ? () => homeRef.current : undefined}
          />
          <TransformComponent
            wrapperStyle={{
              width: '100%',
              height: '100%',
            }}
            contentStyle={{
              width: '100%',
              height: '100%',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <div className="vacuum-map__content">
              <img
                ref={observeImage}
                src={hass.hassUrl(mapUrl)}
                alt="Vacuum Map"
                className="vacuum-map__image"
                onLoad={handleImageLoad}
                onError={handleImageError}
                draggable={false}
              />

              {showFlatHome && homeProps && (
                <HomeMap
                  {...homeProps}
                  key="flat"
                  flat={{
                    picture: placePicture(transform, imageDimensions.width, imageDimensions.height),
                    frame: pictureFrame,
                  }}
                />
              )}

              {showChargerMarker && (
                <ChargerMarker
                  position={chargerPosition}
                  transform={transform}
                  imageWidth={imageDimensions.width}
                  imageHeight={imageDimensions.height}
                />
              )}

              {showVacuumMarker && (
                <VacuumPositionMarker
                  position={vacuumPosition}
                  transform={transform}
                  imageWidth={imageDimensions.width}
                  imageHeight={imageDimensions.height}
                  isCleaning={isCleaning}
                />
              )}

              {showRoomLabels && (
                <RoomLabels
                  rooms={parsedRooms}
                  transform={transform}
                  imageWidth={imageDimensions.width}
                  imageHeight={imageDimensions.height}
                  scale={config.room_label_scale}
                />
              )}

              {selectedMode === 'room' &&
                effectiveRoomViewMode === 'map' &&
                roomSelectionEnabled &&
                !showTiltedHome &&
                imageDimensions.width > 0 &&
                imageDimensions.height > 0 &&
                transform && (
                  <RoomSegments
                    rooms={drawnRooms}
                    selectedRooms={selectedRooms}
                    onRoomToggle={onRoomToggle}
                    transform={transform}
                    imageWidth={imageDimensions.width}
                    imageHeight={imageDimensions.height}
                  />
                )}

              {selectedMode === 'zone' && pictureFrame && (
                <div className="vacuum-map__picture-frame" style={pictureFrame}>
                  {areaSelectionMode === 'zone' ? (
                    <ZoneOverlay
                      zones={zone}
                      onZonesChange={onZoneChange}
                      clearZoneLabel={t('vacuum_map.clear_zone')}
                    />
                  ) : (
                    <SpotOverlay
                      spots={spots}
                      onSpotsChange={onSpotsChange}
                      clearAllLabel={t('vacuum_map.clear_spots')}
                      removeSpotLabel={t('vacuum_map.remove_spot')}
                    />
                  )}
                </div>
              )}
            </div>
          </TransformComponent>
        </TransformWrapper>
      ) : (
        <div className="vacuum-map__placeholder">
          {t('vacuum_map.no_map')}
          <br />
          <small>{t('vacuum_map.looking_for', { entity: mapEntityId })}</small>
        </div>
      )}

      {mapEntity && mapUrl && showTiltedHome && homeProps && <HomeMap {...homeProps} key="tilted" />}

      {selectedMode === 'room' && (
        <>
          {effectiveRoomViewMode === 'map' && roomSelectionEnabled && (
            <div className="vacuum-map__overlay">{t('vacuum_map.room_overlay')}</div>
          )}

          {effectiveRoomViewMode === 'list' && roomSelectionEnabled && (
            <RoomListView rooms={parsedRooms} selectedRooms={selectedRooms} onRoomToggle={onRoomToggle} />
          )}
        </>
      )}

      {selectedMode === 'zone' && areaSelectionMode === 'zone' && (
        <div className="vacuum-map__overlay">
          {zone.length > 0 ? t('vacuum_map.zone_overlay_resize') : t('vacuum_map.zone_overlay_create')}
        </div>
      )}

      {selectedMode === 'zone' && areaSelectionMode === 'spot' && (
        <div className="vacuum-map__overlay">
          {spots.length > 0 ? t('vacuum_map.spot_overlay_add') : t('vacuum_map.spot_overlay_create')}
        </div>
      )}
    </div>
  );
}
