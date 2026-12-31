<script>
import { AMAP_CONFIG } from '../config/map';

export default {
  name: 'OnlineTripMap',
  props: {
    markers: { type: Array, default: () => [] },
    routes: { type: Array, default: () => [] },
    selectedId: { type: String, default: '' },
    center: { type: Array, default: () => [] },
    height: { type: String, default: '320px' },
  },
  emits: ['select', 'error', 'ready'],
  data() {
    return { payloadTick: 0 };
  },
  computed: {
    mapPayload() {
      return {
        tick: this.payloadTick,
        key: AMAP_CONFIG.jsKey,
        securityJsCode: AMAP_CONFIG.securityJsCode,
        markers: this.markers,
        routes: this.routes,
        selectedId: this.selectedId,
        center: this.center,
      };
    },
  },
  mounted() {
    // 个别版本 renderjs 首次属性同步会拿到空值，挂载后主动再推一次。
    this.syncTimer = setTimeout(() => {
      this.payloadTick += 1;
    }, 80);
  },
  beforeUnmount() {
    if (this.syncTimer) clearTimeout(this.syncTimer);
  },
  methods: {
    onSelectPoi(id) {
      this.$emit('select', id);
    },
    onMapReady() {
      this.$emit('ready');
    },
    onMapError(message) {
      this.$emit('error', message);
    },
  },
};
</script>

<template>
  <view
    class="online-trip-map"
    :style="{ height }"
    :prop="mapPayload"
    :change:prop="amapRender.update"
  />
</template>

<script module="amapRender" lang="renderjs">
// 复用 TripStar（AMap JS API 2.0）的接入方式：动态加载 SDK、自定义标记、
// 点击信息窗、按天路线规划并在失败时降级为直线。
const AMAP_PLUGINS = 'AMap.Marker,AMap.Polyline,AMap.InfoWindow,AMap.Driving,AMap.Walking,AMap.Scale';
const DAY_COLORS = ['#b5432a', '#2e6b62', '#b7791f'];
let amapLoader = null;
let amapLoaderKey = '';

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function loadAMapScript(key, securityJsCode) {
  if (typeof window !== 'undefined' && window.AMap) return Promise.resolve(window.AMap);
  if (amapLoader && amapLoaderKey === key) return amapLoader;
  amapLoaderKey = key;
  amapLoader = new Promise((resolve, reject) => {
    if (typeof window === 'undefined' || typeof document === 'undefined') {
      reject(new Error('当前环境不支持地图'));
      return;
    }
    window._AMapSecurityConfig = { securityJsCode: securityJsCode || '' };
    const existing = document.getElementById('lv-amap-js');
    if (existing && window.AMap) {
      resolve(window.AMap);
      return;
    }
    if (existing) existing.remove();
    const script = document.createElement('script');
    script.id = 'lv-amap-js';
    script.src = `https://webapi.amap.com/maps?v=2.0&key=${encodeURIComponent(key)}&plugin=${encodeURIComponent(AMAP_PLUGINS)}`;
    script.async = true;
    const timer = window.setTimeout(() => {
      reject(new Error('高德地图加载超时，请检查网络'));
    }, 20000);
    script.onload = () => {
      window.clearTimeout(timer);
      if (window.AMap) resolve(window.AMap);
      else reject(new Error('高德地图加载失败'));
    };
    script.onerror = () => {
      window.clearTimeout(timer);
      script.remove();
      reject(new Error('高德地图加载失败，请检查网络或 Key'));
    };
    document.head.appendChild(script);
  });
  amapLoader.catch(() => {
    amapLoader = null;
  });
  return amapLoader;
}

function toRoutePoint(raw) {
  if (!raw) return null;
  if (Array.isArray(raw) && raw.length >= 2) {
    const lng = Number(raw[0]);
    const lat = Number(raw[1]);
    return Number.isFinite(lng) && Number.isFinite(lat) ? [lng, lat] : null;
  }
  if (typeof raw.getLng === 'function' && typeof raw.getLat === 'function') {
    const lng = Number(raw.getLng());
    const lat = Number(raw.getLat());
    return Number.isFinite(lng) && Number.isFinite(lat) ? [lng, lat] : null;
  }
  return null;
}

function parsePolylineString(polyline) {
  if (!polyline) return [];
  return String(polyline)
    .split(';')
    .map((pair) => pair.split(','))
    .map((parts) => {
      const lng = Number(parts[0]);
      const lat = Number(parts[1]);
      return Number.isFinite(lng) && Number.isFinite(lat) ? [lng, lat] : null;
    })
    .filter(Boolean);
}

function dedupeRoutePath(points) {
  if (points.length <= 1) return points;
  return points.filter((point, index, array) => {
    if (index === 0) return true;
    const prev = array[index - 1];
    return point[0] !== prev[0] || point[1] !== prev[1];
  });
}

function extractRoutePath(result) {
  const route = result?.routes?.[0] || result?.route?.paths?.[0] || result?.route?.routes?.[0] || null;
  if (!route) return [];
  const steps = route.steps || [];
  const points = [];
  steps.forEach((step) => {
    if (Array.isArray(step?.path)) {
      step.path.forEach((node) => {
        const point = toRoutePoint(node);
        if (point) points.push(point);
      });
      return;
    }
    if (typeof step?.polyline === 'string') points.push(...parsePolylineString(step.polyline));
  });
  if (points.length > 1) return dedupeRoutePath(points);
  if (typeof route?.polyline === 'string') {
    const fromRoute = dedupeRoutePath(parsePolylineString(route.polyline));
    if (fromRoute.length > 1) return fromRoute;
  }
  return [];
}

function searchRoutePath(AMap, start, end) {
  return new Promise((resolve) => {
    const Driving = AMap.Driving;
    if (!Driving) {
      resolve(null);
      return;
    }
    try {
      const service = new Driving({ policy: AMap.DrivingPolicy?.LEAST_TIME ?? 0 });
      service.search(start, end, (status, result) => {
        if (status !== 'complete') {
          resolve(null);
          return;
        }
        const path = extractRoutePath(result);
        resolve(path.length > 1 ? path : null);
      });
    } catch {
      resolve(null);
    }
  });
}

export default {
  data() {
    return {
      map: null,
      overlays: [],
      infoWindow: null,
      generation: 0,
      routeCache: null,
      routeSignature: '',
    };
  },
  beforeUnmount() {
    this.generation += 1;
    if (this.map) {
      try {
        this.map.destroy();
      } catch (error) {
        console.warn('[lvyou] 地图销毁失败', error);
      }
      this.map = null;
    }
    this.overlays = [];
  },
  methods: {
    async update(payload) {
      if (!payload || typeof payload !== 'object') return;
      const generation = ++this.generation;
      if (!payload.key) {
        this.reportError('未配置高德地图 Key');
        return;
      }
      try {
        const AMap = await loadAMapScript(payload.key, payload.securityJsCode);
        if (generation !== this.generation) return;
        if (!this.map) this.createMap(AMap, payload);
        if (!this.map) return;
        this.reportReady();
        this.renderMap(AMap, payload, generation);
      } catch (error) {
        if (generation !== this.generation) return;
        console.warn('[lvyou] 高德地图加载失败', error);
        this.reportError(error instanceof Error ? error.message : '地图加载失败');
      }
    },
    createMap(AMap, payload) {
      const el = this.$el;
      if (!el) throw new Error('地图容器未就绪');
      this.map = new AMap.Map(el, {
        zoom: 12,
        viewMode: '2D',
        mapStyle: 'amap://styles/normal',
        resizeEnable: true,
        dragEnable: true,
        zoomEnable: true,
        rotateEnable: false,
        pitchEnable: false,
      });
      try {
        this.map.addControl(new AMap.Scale());
      } catch {
        // 比例尺控件不可用时不影响地图展示
      }
      this.infoWindow = new AMap.InfoWindow({
        offset: new AMap.Pixel(0, -20),
        closeWhenClickMap: true,
      });
    },
    reportReady() {
      try {
        this.$ownerInstance.callMethod('onMapReady');
      } catch (error) {
        console.warn('[lvyou] 地图 ready 回传失败', error);
      }
    },
    reportError(message) {
      try {
        this.$ownerInstance.callMethod('onMapError', String(message || '地图加载失败'));
      } catch (error) {
        console.warn('[lvyou] 地图错误回传失败', error);
      }
    },
    renderMap(AMap, payload, generation) {
      if (!this.map) return;
      if (this.overlays.length) this.map.remove(this.overlays);
      this.overlays = [];
      if (this.infoWindow) this.infoWindow.close();

      const markers = (payload.markers || []).filter(
        (marker) => Number.isFinite(Number(marker.lng)) && Number.isFinite(Number(marker.lat)),
      );
      const markerObjects = markers.map((marker, index) => {
        const overlay = new AMap.Marker({
          position: [Number(marker.lng), Number(marker.lat)],
          anchor: 'center',
          content: this.markerHtml(marker, marker.id === payload.selectedId),
          zIndex: marker.id === payload.selectedId ? 140 : 120 + index,
        });
        overlay.on('click', () => {
          this.openInfo(AMap, marker);
          try {
            this.$ownerInstance.callMethod('onSelectPoi', marker.id);
          } catch (error) {
            console.warn('[lvyou] 选点回传失败', error);
          }
        });
        return overlay;
      });
      if (markerObjects.length) {
        this.map.add(markerObjects);
        this.overlays.push(...markerObjects);
        this.map.setFitView(markerObjects, true);
      } else if (Array.isArray(payload.center) && payload.center.length === 2) {
        this.map.setZoomAndCenter(11, [Number(payload.center[0]), Number(payload.center[1])]);
      }
      void this.renderRoutes(AMap, payload, generation);
    },
    markerHtml(marker, selected) {
      const label = marker.label
        ? `<span class="lv-amap-marker-label">${escapeHtml(marker.label)}</span>`
        : '<span class="lv-amap-marker-dot"></span>';
      return `<div class="lv-amap-marker cat-${escapeHtml(marker.cat || 'other')}${selected ? ' is-selected' : ''}"><div class="lv-amap-marker-pin">${label}</div></div>`;
    },
    categoryLabel(category) {
      return category === 'spot'
        ? '景点'
        : category === 'food'
          ? '美食'
          : category === 'transit'
            ? '交通'
            : category === 'stay'
              ? '住宿'
              : '其他';
    },
    openInfo(AMap, marker) {
      if (!this.infoWindow) return;
      const meta = [this.categoryLabel(marker.cat), marker.district]
        .filter(Boolean)
        .map(escapeHtml)
        .join(' · ');
      const html = `<div class="lv-amap-info"><div class="lv-amap-info-title">${escapeHtml(marker.name)}</div>${meta ? `<div class="lv-amap-info-meta">${meta}</div>` : ''}</div>`;
      this.infoWindow.setContent(html);
      this.infoWindow.open(this.map, [Number(marker.lng), Number(marker.lat)]);
    },
    async renderRoutes(AMap, payload, generation) {
      const routes = Array.isArray(payload.routes) ? payload.routes : [];
      const signature = JSON.stringify(routes);
      let planned = this.routeCache && this.routeSignature === signature ? this.routeCache : null;
      if (!planned) {
        planned = await this.planRoutes(AMap, routes);
        if (generation !== this.generation) return;
        this.routeSignature = signature;
        this.routeCache = planned;
      }
      if (generation !== this.generation || !this.map) return;
      const polylines = planned.map(
        (route) =>
          new AMap.Polyline({
            path: route.path,
            strokeColor: route.color,
            strokeWeight: route.planned ? 4 : 3,
            strokeOpacity: route.planned ? 0.9 : 0.7,
            strokeStyle: route.planned ? 'solid' : 'dashed',
            strokeDasharray: route.planned ? undefined : [9, 8],
            lineJoin: 'round',
            lineCap: 'round',
            showDir: true,
            zIndex: 90,
          }),
      );
      if (polylines.length) {
        this.map.add(polylines);
        this.overlays.push(...polylines);
      }
    },
    async planRoutes(AMap, routes) {
      const result = [];
      for (const route of routes) {
        const points = (route.points || [])
          .map((point) => [Number(point[0]), Number(point[1])])
          .filter((point) => Number.isFinite(point[0]) && Number.isFinite(point[1]));
        if (points.length < 2) continue;
        const color = DAY_COLORS[(Number(route.day || 1) - 1 + DAY_COLORS.length) % DAY_COLORS.length];
        for (let index = 0; index < points.length - 1; index += 1) {
          const start = points[index];
          const end = points[index + 1];
          const path = await searchRoutePath(AMap, start, end);
          if (path && path.length > 1) result.push({ color, path, planned: true });
          else result.push({ color, path: [start, end], planned: false });
        }
      }
      return result;
    },
  },
};
</script>

<style>
.online-trip-map {
  position: relative;
  width: 100%;
  border-radius: var(--radius-lg, 16px);
  overflow: hidden;
  background: var(--surface-2, #f2eee6);
}
.lv-amap-marker {
  width: 30px;
  height: 30px;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}
.lv-amap-marker-pin {
  width: 25px;
  height: 25px;
  border-radius: 50%;
  border: 2px solid #ffffff;
  background: var(--text-3, #8a857a);
  box-shadow: 0 2px 6px rgba(0, 0, 0, 0.28);
  display: flex;
  align-items: center;
  justify-content: center;
  color: #ffffff;
  font-family: -apple-system, BlinkMacSystemFont, 'PingFang SC', 'Microsoft YaHei', sans-serif;
  font-size: 12px;
  font-weight: 700;
  line-height: 1;
  box-sizing: border-box;
}
.lv-amap-marker.cat-spot .lv-amap-marker-pin { background: var(--accent, #2e6b62); }
.lv-amap-marker.cat-food .lv-amap-marker-pin { background: var(--primary, #b5432a); }
.lv-amap-marker.cat-transit .lv-amap-marker-pin { background: var(--warning, #b7791f); }
.lv-amap-marker.cat-stay .lv-amap-marker-pin { background: #3b6ea5; }
.lv-amap-marker.cat-other .lv-amap-marker-pin { background: var(--text-3, #8a857a); }
.lv-amap-marker.is-selected .lv-amap-marker-pin {
  box-shadow: 0 0 0 4px rgba(181, 67, 42, 0.3), 0 2px 8px rgba(0, 0, 0, 0.3);
  transform: scale(1.1);
}
.lv-amap-marker-label { color: #ffffff; font-weight: 700; }
.lv-amap-marker-dot { width: 7px; height: 7px; border-radius: 50%; background: #ffffff; display: block; }
.lv-amap-info { padding: 2px 4px; }
.lv-amap-info-title { color: #1c1b18; font-size: 14px; font-weight: 600; line-height: 1.4; white-space: nowrap; }
.lv-amap-info-meta { margin-top: 2px; color: #6f6a60; font-size: 12px; line-height: 1.4; }
</style>
