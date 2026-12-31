<script setup lang="ts">
import { computed } from 'vue';
// #ifdef APP-PLUS
import { ICON_PATHS } from './icon-paths';
// #endif
// #ifndef APP-PLUS
import {
  ArrowDown,
  ArrowUp,
  BedDouble,
  Bookmark,
  BookOpen,
  Building2,
  CalendarDays,
  Car,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  CircleAlert,
  CircleDashed,
  Clock,
  Compass,
  Database,
  Dices,
  Download,
  Ellipsis,
  ExternalLink,
  Flame,
  Footprints,
  GripVertical,
  Heart,
  Image as ImageIcon,
  Info,
  LayoutGrid,
  Link,
  List,
  LoaderCircle,
  LogOut,
  LocateFixed,
  Map as MapIcon,
  MapPin,
  MapPinOff,
  MessageCircle,
  Navigation,
  NotebookPen,
  Pencil,
  Plus,
  RefreshCw,
  RotateCw,
  Route,
  Search,
  Server,
  Settings,
  Share2,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Tag,
  Ticket,
  TrainFront,
  Trash2,
  TriangleAlert,
  Upload,
  UserRound,
  Utensils,
  UtensilsCrossed,
  Wallet,
  Wifi,
  WifiOff,
  X,
} from 'lucide-vue-next';

const iconMap = {
  'arrow-down': ArrowDown,
  'arrow-up': ArrowUp,
  'bed-double': BedDouble,
  bookmark: Bookmark,
  'book-open': BookOpen,
  'building-2': Building2,
  'calendar-days': CalendarDays,
  car: Car,
  check: Check,
  'check-circle': CheckCircle2,
  'chevron-down': ChevronDown,
  'chevron-left': ChevronLeft,
  'chevron-right': ChevronRight,
  'chevron-up': ChevronUp,
  'circle-alert': CircleAlert,
  'circle-dashed': CircleDashed,
  clock: Clock,
  compass: Compass,
  database: Database,
  dices: Dices,
  download: Download,
  ellipsis: Ellipsis,
  'external-link': ExternalLink,
  flame: Flame,
  footprints: Footprints,
  'grip-vertical': GripVertical,
  heart: Heart,
  image: ImageIcon,
  info: Info,
  'layout-grid': LayoutGrid,
  link: Link,
  list: List,
  'loader-circle': LoaderCircle,
  'log-out': LogOut,
  'locate-fixed': LocateFixed,
  map: MapIcon,
  'map-pin': MapPin,
  'map-pin-off': MapPinOff,
  'message-circle': MessageCircle,
  navigation: Navigation,
  'notebook-pen': NotebookPen,
  pencil: Pencil,
  plus: Plus,
  'refresh-cw': RefreshCw,
  'rotate-cw': RotateCw,
  route: Route,
  search: Search,
  server: Server,
  settings: Settings,
  share: Share2,
  sliders: SlidersHorizontal,
  sparkles: Sparkles,
  sun: Sun,
  tag: Tag,
  ticket: Ticket,
  'train-front': TrainFront,
  'trash-2': Trash2,
  'triangle-alert': TriangleAlert,
  upload: Upload,
  'user-round': UserRound,
  utensils: Utensils,
  'utensils-crossed': UtensilsCrossed,
  wallet: Wallet,
  wifi: Wifi,
  'wifi-off': WifiOff,
  x: X,
} as const;
// #endif

export type IconName = keyof typeof ICON_PATHS;

const props = withDefaults(
  defineProps<{
    name: IconName;
    size?: number;
    strokeWidth?: number;
    label?: string;
  }>(),
  {
    size: 20,
    strokeWidth: 1.75,
    label: '',
  },
);

// App 端（uni-app App-Vue）不会渲染自定义组件里的原生 <svg> 标签，
// 这里用 Lucide 的路径数据生成 SVG data URI，再通过 CSS mask 上色。
// #ifdef APP-PLUS
const maskStyle = computed(() => {
  const body = ICON_PATHS[props.name];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="black" stroke-width="${props.strokeWidth}" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
  const uri = `url("data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}")`;
  return {
    width: `${props.size}px`,
    height: `${props.size}px`,
    backgroundColor: 'currentColor',
    WebkitMaskImage: uri,
    maskImage: uri,
    WebkitMaskRepeat: 'no-repeat',
    maskRepeat: 'no-repeat',
    WebkitMaskPosition: 'center',
    maskPosition: 'center',
    WebkitMaskSize: 'contain',
    maskSize: 'contain',
  };
});
// #endif
</script>

<template>
  <!-- #ifdef APP-PLUS -->
  <view
    class="app-icon app-icon-mask"
    :style="maskStyle"
    :aria-label="props.label || undefined"
    :aria-hidden="props.label ? undefined : 'true'"
  />
  <!-- #endif -->
  <!-- #ifndef APP-PLUS -->
  <component
    :is="iconMap[props.name]"
    :size="props.size"
    :stroke-width="props.strokeWidth"
    :aria-label="props.label || undefined"
    :aria-hidden="props.label ? undefined : 'true'"
    class="app-icon"
  />
  <!-- #endif -->
</template>

<style scoped>
.app-icon {
  display: inline-block;
  flex: none;
  vertical-align: -0.15em;
}
.app-icon-mask {
  background-color: currentColor;
}
</style>
