<script setup lang="ts">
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

export type IconName = keyof typeof iconMap;

withDefaults(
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
</script>

<template>
  <component
    :is="iconMap[name]"
    :size="size"
    :stroke-width="strokeWidth"
    :aria-label="label || undefined"
    :aria-hidden="label ? undefined : 'true'"
    class="app-icon"
  />
</template>

<style scoped>
.app-icon {
  display: inline-block;
  flex: none;
  vertical-align: -0.15em;
}
</style>
