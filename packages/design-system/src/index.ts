export { cn } from "./lib/utils";
export { reveal } from "./lib/reveal";

// ── Interaction-state contract (ADR-0013 §7 layer 2, #273) ────────────────────
export { interactiveBase } from "./primitives/interactive-base";

// ── Primitives (owned shadcn components) ──────────────────────────────────────
export { Button, buttonVariants, type ButtonProps } from "./primitives/button";
export { Link, linkVariants, type LinkProps } from "./primitives/link";
export { Input, inputVariants, type InputProps } from "./primitives/input";
// #5207 — a date and a time on a 24-hour clock, in every browser language.
export {
  DateTimeInput,
  dateTimeProblem,
  type DateTimeInputProps,
} from "./primitives/date-time-input";
export { DisclosureSummary } from "./primitives/disclosure-summary";
export {
  NativeSelect,
  type NativeSelectProps,
} from "./primitives/native-select";
export { Label } from "./primitives/label";
export {
  Card,
  CardHeader,
  CardFooter,
  CardTitle,
  CardDescription,
  CardContent,
} from "./primitives/card";
export {
  useFormField,
  Form,
  FormItem,
  FormLabel,
  FormControl,
  FormDescription,
  FormMessage,
  FormErrorSummary,
  FormField,
  type FormErrorSummaryItem,
  type FormErrorSummaryProps,
} from "./primitives/form";
export {
  InputOTP,
  InputOTPGroup,
  InputOTPSlot,
  InputOTPSeparator,
} from "./primitives/input-otp";
export { Tabs, TabsList, TabsTrigger, TabsContent } from "./primitives/tabs";
// ── 014 modal element class (#1339, Stage A #1337) — adopted from official
//    shadcn/ui `dialog` + `alert-dialog` (MIT) on their Radix substrate. Built
//    once here because 014's recordings panel and 007's mark-ended command
//    (#1338) both confirm in a modal (#1280/#1336 shared-class rule).
export {
  Dialog,
  DialogPortal,
  DialogOverlay,
  DialogTrigger,
  DialogClose,
  DialogContent,
  DialogHeader,
  DialogFooter,
  DialogTitle,
  DialogDescription,
} from "./primitives/dialog";
export {
  AlertDialog,
  AlertDialogPortal,
  AlertDialogOverlay,
  AlertDialogTrigger,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogFooter,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogAction,
  AlertDialogCancel,
} from "./primitives/alert-dialog";
// ── Side panel / record inspector (#2396, owner decision on #2377) — adopted
//    from official shadcn/ui `sheet` (MIT) on the same Radix Dialog substrate.
//    Non-modal inspector at ≥ lg, modal full cover below; ↑/↓ record paging.
export {
  Sheet,
  SheetPortal,
  SheetOverlay,
  SheetTrigger,
  SheetClose,
  SheetContent,
  SheetHeader,
  SheetBody,
  SheetFooter,
  SheetTitle,
  SheetDescription,
  type SheetProps,
  type SheetContentProps,
  type SheetSize,
  type SheetNavigateDirection,
} from "./primitives/sheet";
// ── 012 authoring controls (#1283, Stage A #1282) ─────────────────────────────
export { Textarea, type TextareaProps } from "./primitives/textarea";
// 048 EARS-2 (#3511) — the material body editor: TipTap trimmed to the
// `@ds/schemas` body allowlist.
export {
  RichTextEditor,
  RICH_TEXT_EDITOR_COPY,
  materialBodyExtensions,
  type RichTextEditorProps,
  type RichTextEditorCopy,
} from "./primitives/rich-text-editor";
export {
  MediaDropzone,
  type MediaDropzoneProps,
} from "./primitives/media-dropzone";

// ── New-language primitives (#513, source §05–§08) ────────────────────────────
export {
  FilterChip,
  filterChipVariants,
  type FilterChipProps,
} from "./primitives/filter-chip";
export { Badge, badgeVariants, type BadgeProps } from "./primitives/badge";
export { ContactChip, type ContactChipProps } from "./primitives/contact-chip";
export { Avatar, avatarVariants, type AvatarProps } from "./primitives/avatar";
export { HEADER_CHIP_SURFACE } from "./primitives/header-chip";
export { Checkbox, type CheckboxProps } from "./primitives/checkbox";
export { Radio, type RadioProps } from "./primitives/radio";
export { Switch, type SwitchProps } from "./primitives/switch";
export { StarRating, StarScore, type StarRatingProps } from "./primitives/star-rating";
export { Alert, alertVariants, type AlertProps } from "./primitives/alert";
export { SaveRefusal, SaveRefusalLine } from "./primitives/save-refusal";
export { Skeleton } from "./primitives/skeleton";
export { DayBand } from "./primitives/day-band";
export {
  EventFormatCalendarIcon,
  EventFormatMark,
  type EventFormat,
  type EventFormatMarkProps,
} from "./primitives/event-format-mark";
export {
  WebinarCard,
  type WebinarCardProps,
  type WebinarCardSpeaker,
} from "./primitives/webinar-card";
export {
  WebinarPageContent,
  type WebinarPageContentProps,
  type WebinarPageSpeaker,
  type WebinarPagePartner,
} from "./primitives/webinar-page-content";
export {
  WebinarStatusCard,
  type WebinarStatusCardProps,
} from "./primitives/webinar-status-card";
export {
  WebinarRecordingPlaque,
  type WebinarRecordingPlaqueProps,
} from "./primitives/webinar-recording-plaque";
export {
  WebinarRoomLayout,
  type WebinarRoomLayoutProps,
  type WebinarRoomPollSlot,
} from "./primitives/webinar-room";

// ── Layout primitive (#514, source §09 «Раскладка и ритм») ─────────────────────
export {
  Container,
  containerVariants,
  type ContainerProps,
} from "./primitives/container";

// ── Field primitives (#197) ───────────────────────────────────────────────────
export {
  EmailField,
  PhoneField,
  OtpField,
  PasswordField,
  IdentifierField,
  EmailFieldSchema,
  PhoneFieldSchema,
  IdentifierFieldSchema,
  OtpCodeFieldSchema,
  NewPasswordFieldSchema,
  CurrentPasswordFieldSchema,
  maskPhoneInput,
} from "./primitives/fields";

// ── Blocks (#235 / #227) ──────────────────────────────────────────────────────
export { AuthLayout, AuthCard, OtpFocusScreen } from "./blocks";

// 028 EARS-7 (#1966) — the legal-document reading surface and the Markdown→ToC
// helper it renders through.
export {
  LegalDocument,
  LEGAL_DOCUMENT_COPY,
  formatEditionLine,
  type LegalDocumentProps,
  type LegalDocumentState,
  type LegalDocumentContent,
  type LegalDocumentCopy,
  type LegalDocumentNeighbour,
} from "./blocks/legal-document";
// 048 EARS-2 / EARS-12 (#3511) — the ONE renderer of a material body.
export {
  RichTextContent,
  RICH_TEXT_SAME_TAB_HOSTS,
  type RichTextContentProps,
} from "./blocks/rich-text-content";
// 048 EARS-12 / EARS-3 (#3514) — the reading-page body, shared by the Academy
// route and the admin preview.
export {
  MaterialArticle,
  MATERIAL_ARTICLE_COPY,
  formatMaterialPublishedDay,
  type MaterialArticleContent,
  type MaterialArticleProps,
} from "./blocks/material-article";
export {
  parseLegalDocument,
  type LegalDocumentTocEntry,
  type ParsedLegalDocument,
} from "./lib/markdown-document";
