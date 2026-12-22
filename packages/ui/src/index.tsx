"use client";

import { FluentProvider } from "@fluentui/react-provider";
import { Button } from "@fluentui/react-button";
import { Text } from "@fluentui/react-text";
import { webDarkTheme, webLightTheme, type Theme } from "@fluentui/react-theme";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  type PropsWithChildren,
} from "react";
import { Cross2Icon, InfoCircledIcon, ReloadIcon } from "@radix-ui/react-icons";
import {
  applyDisplayPreferences,
  defaultDisplayPreferences,
  initialPresentation,
  loadDisplayPreferences,
  nextDisplayPreferences,
  readPresentation,
  resolveEffectiveTheme,
  saveDisplayPreferences,
  type DensityChoice,
  type DisplayPreferences,
  type FontScale,
  type PresentationPreference,
  type ResolvedTheme,
  type ThemeChoice,
  type UIAppearance,
} from "./presentation";

export { Button, Text };
export * from "./controls";
export * from "./presentation";
/*
 * Redesign primitives (./components/ui/*). How they stay apart from the current screens:
 * - every data-slot starts with "cv-", so selectors for the old [data-slot="..."] names
 *   never match them;
 * - the parts that render a globally styled tag (button, input, select, textarea, a,
 *   h1-h4, p, small) with their own focus, size and type classes carry data-cv-primitive
 *   (Button, inputs, triggers with their own styles, the accordion header, titles and
 *   descriptions). Bare-tag-subject rules in reference/styles/{base,workspace,details}.css
 *   and styles.css use the D1 wrapper
 *   :where(:not([data-cv-primitive], [data-cv-screen] :not([data-cv-legacy], [data-cv-legacy] *))),
 *   while D3 safety rules (font: inherit, cursor, 3px focus ring, 44px min-height, and
 *   white-space in base.css; focus-visible and reduced-motion button:active in styles.css;
 *   and forced-colors in workspace.css) exclude only [data-cv-primitive] via
 *   :where(:not([data-cv-primitive])); both keep their specificity and their effect on every
 *   unmarked legacy element;
 * - parts with no focus or size classes of their own are deliberately left unmarked and keep
 *   the global rules (44px floor, 3px outline): PopoverTrigger, Badge, and the Radix triggers
 *   and closes re-exported as-is (DialogTrigger/Close, SheetTrigger/Close, AlertDialogTrigger,
 *   DropdownMenuTrigger, TooltipTrigger). Use them with asChild around a Button, which brings
 *   its own marker. The close buttons inside DialogContent, DialogFooter and SheetContent are
 *   Buttons, so they are marked.
 * Known limit: after #0b (gemini/ui-legacy-scope-tags), base.css, styles.css,
 * workspace.css, and details.css D1-wrap 100% of non-D3 bare-tag-subject rules as well as
 * the Decision A2 universal-selector exception (.new-workspace *, *::before, *::after);
 * D3 safety rules use PRIM-only, while D3 globals and 2 mixed :is(...) subject selectors
 * (workspace.css ~L1582, details.css ~L78) stay unwrapped. Legacy CSS that can still reach
 * primitives and [data-cv-screen] descendants (measured on origin/main e6de7c9):
 * - reference/styles/screens.css (2,303 lines, 206 bare-tag-subject selectors);
 * - apps/desktop/src/reference-live.css (729 lines, 48 bare-tag-subject selectors);
 * - design.css (458 lines, 101 .cv-* selectors incl. 25 bare-tag descendants — migrated
 *   screens must not use .cv-* classes);
 * - reference/styles/brand.css (57 lines, 12 selectors incl. 6 bare-tag-subject such as
 *   .logo-mark > svg);
 * - per-screen apps/desktop/src/<screen>/style.css (12 files, 4,108 lines, 208 bare-tag-subject
 *   selectors incl. support/style.css [308 lines, 3 bare-tag] and announcements/style.css
 *   [195 lines, 0 bare-tag] from PR #73), plus 4 auxiliary screen CSS files, since removed (overview.css,
 *   candidates/reference-profile.css, companies/reference-layout.css,
 *   positions/reference-details.css: 539 lines, 41 bare-tag-subject), these legacy rules
 *   stay as they are until the screens move to the new interface in the future.
 */
export { cn } from "./lib/utils";
export {
  AppShell,
  STAFF_NAV_ICONS,
  STAFF_NAV_LABELS,
  type AppNavBadgeFormat,
  type AppNavBadgeTone,
  type AppNavGroup,
  type AppNavIcon,
  type AppNavItem,
  type AppQuickRoute,
  type AppSearchHit,
  type AppShellProps,
  type StaffRoute,
} from "./components/AppShell";
export { BrandLogo, type BrandLogoProps } from "./components/BrandLogo";
export {
  StateNotice as UiStateNotice,
  type StateNoticeKind,
  type StateNoticeProps,
} from "./components/StateNotice";
export {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "./components/ui/accordion";
export {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "./components/ui/alert-dialog";
export { Badge, badgeVariants, type BadgeProps } from "./components/ui/badge";
export {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "./components/ui/breadcrumb";
export { buttonVariants, type ButtonProps } from "./components/ui/button";
export {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "./components/ui/card";
export {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
  DialogTrigger,
} from "./components/ui/dialog";
export {
  DonutChart,
  computeDonutArcs,
  type DonutArcGeometry,
  type DonutChartProps,
  type DonutSegment,
} from "./components/ui/donut-chart";
export {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "./components/ui/dropdown-menu";
export { InfoHint, type InfoHintProps } from "./components/ui/info-hint";
export { Label } from "./components/ui/label";
export {
  Popover,
  PopoverAnchor,
  PopoverContent,
  PopoverTrigger,
} from "./components/ui/popover";
export { Progress } from "./components/ui/progress";
export {
  Select as SelectRoot,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectScrollDownButton,
  SelectScrollUpButton,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "./components/ui/select";
export { Separator } from "./components/ui/separator";
export {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "./components/ui/sheet";
export { Switch } from "./components/ui/switch";
export {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "./components/ui/table";
export { Tabs, TabsContent, TabsList, TabsTrigger } from "./components/ui/tabs";
export {
  ToggleGroup,
  ToggleGroupItem,
  toggleGroupItemVariants,
} from "./components/ui/toggle-group";
export {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "./components/ui/tooltip";

const DARK_COLOR_SCHEME_QUERY = "(prefers-color-scheme: dark)";

const useIsomorphicLayoutEffect =
  typeof window !== "undefined" ? useLayoutEffect : useEffect;

const FONT_SCALE_MULTIPLIERS: Record<FontScale, number> = {
  normal: 1,
  large: 1.125,
  xlarge: 1.25,
};

const SCALED_TYPOGRAPHY_KEYS = [
  "fontSizeBase100",
  "fontSizeBase200",
  "fontSizeBase300",
  "fontSizeBase400",
  "fontSizeBase500",
  "fontSizeBase600",
  "lineHeightBase100",
  "lineHeightBase200",
  "lineHeightBase300",
  "lineHeightBase400",
  "lineHeightBase500",
  "lineHeightBase600",
] as const;

export interface ResolveFluentThemeInput {
  appearance?: UIAppearance | undefined;
  dark: boolean;
  highContrast?: boolean | undefined;
  fontScale?: FontScale | undefined;
}

function scalePxToken(value: string, multiplier: number): string {
  const match = /^(\d+(?:\.\d+)?)px$/u.exec(value.trim());
  if (!match?.[1]) return value;
  const scaled = Number.parseFloat(match[1]) * multiplier;
  const formatted = Number.isInteger(scaled)
    ? String(scaled)
    : Number(scaled.toFixed(2)).toString();
  return `${formatted}px`;
}

export function resolveFluentTheme({
  appearance = "default",
  dark,
  highContrast = false,
  fontScale = "normal",
}: ResolveFluentThemeInput): Theme {
  const baseTheme: Theme = dark
    ? webDarkTheme
    : appearance === "default" && !highContrast
      ? { ...webLightTheme, colorNeutralBackground1: "#fcfcfd" }
      : webLightTheme;

  const theme: Theme = {
    ...baseTheme,
    fontFamilyBase:
      appearance === "reference"
        ? '"Inter", sans-serif'
        : '"CV System", "Segoe UI", Arial, sans-serif',
  };

  // Known limits of high contrast here:
  // - colorNeutralForeground3 keeps Fluent's value (#616161 on white, about 6.2:1), below the
  //   AAA 7:1 that the v2 tokens in tokens.css meet, also when highContrast is on. Live
  //   screens remap it to --readable-muted; other Fluent controls show the Fluent value.
  // - On live screens `.live-workspace` (apps/desktop/src/reference-live.css) remaps the Fluent
  //   colour variables to the reference tokens, so the values below never reach those controls;
  //   high contrast arrives there only through the v2 reference tokens under html[data-ui="v2"].
  if (highContrast) {
    Object.assign(
      theme,
      dark
        ? {
            colorNeutralBackground1: "#000000",
            colorNeutralBackground2: "#0a0a0a",
            colorNeutralForeground1: "#ffffff",
            colorNeutralForeground2: "#ffffff",
            colorNeutralStroke1: "#ffffff",
            colorNeutralStroke2: "#ffffff",
            colorBrandBackground: "#9ec5ff",
            colorBrandBackgroundHover: "#c4ddff",
            colorBrandBackgroundPressed: "#7faeff",
            colorBrandStroke1: "#9ec5ff",
            colorCompoundBrandStroke: "#9ec5ff",
            colorCompoundBrandForeground1: "#9ec5ff",
            colorNeutralForegroundOnBrand: "#000000",
            ...(appearance === "reference"
              ? { borderRadiusMedium: "12px" }
              : {}),
          }
        : {
            colorNeutralBackground1: "#ffffff",
            colorNeutralBackground2: "#f5f5f5",
            colorNeutralForeground1: "#000000",
            colorNeutralForeground2: "#000000",
            colorNeutralStroke1: "#000000",
            colorNeutralStroke2: "#000000",
            colorBrandBackground: "#002395",
            colorBrandBackgroundHover: "#00145c",
            colorBrandBackgroundPressed: "#000e42",
            colorBrandStroke1: "#002395",
            colorCompoundBrandStroke: "#002395",
            colorCompoundBrandForeground1: "#002395",
            colorNeutralForegroundOnBrand: "#ffffff",
            ...(appearance === "reference"
              ? { borderRadiusMedium: "12px" }
              : {}),
          },
    );
  } else if (appearance === "reference") {
    Object.assign(
      theme,
      dark
        ? {
            colorNeutralBackground1: "#0c0f16",
            colorNeutralBackground2: "#141923",
            colorNeutralBackground3: "#1c2230",
            colorNeutralForeground1: "#f1f5f9",
            colorNeutralForeground2: "#c4cedd",
            colorNeutralStroke1: "#6c7990",
            colorNeutralStroke2: "#2d3748",
            colorBrandBackground: "#1e49c9",
            colorBrandBackgroundHover: "#193ea8",
            colorBrandBackgroundPressed: "#14338c",
            colorBrandStroke1: "#7faeff",
            colorCompoundBrandStroke: "#7faeff",
            colorCompoundBrandForeground1: "#7faeff",
            colorNeutralForegroundOnBrand: "#ffffff",
            borderRadiusMedium: "12px",
          }
        : {
            colorNeutralBackground1: "rgb(253, 253, 255)",
            colorBrandBackground: "#003eb8",
            colorBrandBackgroundHover: "#0032a0",
            colorCompoundBrandStroke: "#003eb8",
            colorCompoundBrandForeground1: "#003eb8",
            borderRadiusMedium: "12px",
          },
    );
  }

  const multiplier = FONT_SCALE_MULTIPLIERS[fontScale];
  if (multiplier !== 1) {
    for (const key of SCALED_TYPOGRAPHY_KEYS) {
      theme[key] = scalePxToken(baseTheme[key], multiplier);
    }
  }

  return theme;
}

const PresentationContext = createContext<{
  preference: PresentationPreference;
  change: (value: unknown) => void;
  setTheme: (theme: ThemeChoice) => void;
} | null>(null);

export interface DisplayPreferencesContextValue {
  preferences: DisplayPreferences;
  resolvedTheme: ResolvedTheme;
  setPreferences: (
    next:
      DisplayPreferences | ((prev: DisplayPreferences) => DisplayPreferences),
  ) => void;
  updatePreferences: (
    patch:
      | Partial<DisplayPreferences>
      | ((prev: DisplayPreferences) => DisplayPreferences),
  ) => void;
  resetPreferences: () => void;
}

export const DisplayPreferencesContext =
  createContext<DisplayPreferencesContextValue | null>(null);

export function usePresentation() {
  const context = useContext(PresentationContext);
  if (!context) throw new Error("UI_PROVIDER_REQUIRED");
  return context;
}

export function useDisplayPreferences() {
  const context = useContext(DisplayPreferencesContext);
  if (!context) throw new Error("UI_PROVIDER_REQUIRED");
  return context;
}

export interface UIProviderProps {
  appearance?: UIAppearance | undefined;
  persist?: boolean | undefined;
  initial?:
    | {
        theme?: ThemeChoice | undefined;
        density?: DensityChoice | undefined;
      }
    | undefined;
}

function resolveInitialPreferences(
  appearance: UIAppearance,
  initial: UIProviderProps["initial"],
): DisplayPreferences {
  const loaded = loadDisplayPreferences(
    undefined,
    defaultDisplayPreferences(appearance),
  );
  if (initial?.theme !== undefined) {
    const validated = readPresentation({
      theme: initial.theme,
      density: initialPresentation.density,
    });
    return { ...loaded, theme: validated.theme };
  }
  return loaded;
}

function resolveInitialDensity(
  initial: UIProviderProps["initial"],
): DensityChoice {
  if (initial?.density === undefined) return initialPresentation.density;
  return readPresentation({
    theme: initialPresentation.theme,
    density: initial.density,
  }).density;
}

function getDarkMediaQuery(): MediaQueryList | null {
  if (typeof window === "undefined") return null;
  const browserWindow = window as Partial<Pick<Window, "matchMedia">>;
  if (typeof browserWindow.matchMedia !== "function") return null;
  try {
    return browserWindow.matchMedia(DARK_COLOR_SCHEME_QUERY);
  } catch {
    return null;
  }
}

export function UIProvider({
  children,
  appearance = "default",
  persist = true,
  initial,
}: PropsWithChildren<UIProviderProps>) {
  const [preferences, setPreferencesState] = useState<DisplayPreferences>(() =>
    resolveInitialPreferences(appearance, initial),
  );
  const [persistRevision, setPersistRevision] = useState(0);
  const [density, setDensity] = useState<DensityChoice>(() =>
    resolveInitialDensity(initial),
  );
  const [systemDark, setSystemDark] = useState<boolean>(
    () => getDarkMediaQuery()?.matches ?? false,
  );

  useEffect(() => {
    const media = getDarkMediaQuery();
    if (!media) return;
    const update = () => {
      setSystemDark(media.matches);
    };
    update();
    if (preferences.theme !== "system") return;
    media.addEventListener("change", update);
    return () => {
      media.removeEventListener("change", update);
    };
  }, [preferences.theme]);

  const resolvedTheme = resolveEffectiveTheme(preferences.theme, systemDark);
  const dark = resolvedTheme === "dark";

  useIsomorphicLayoutEffect(() => {
    if (typeof document === "undefined") return;
    const root = document.documentElement;
    const previous = {
      dark: root.classList.contains("dark"),
      highContrast: root.classList.contains("high-contrast"),
      theme: root.dataset["theme"],
      fontScale: root.dataset["fontScale"],
      reducedMotion: root.dataset["reducedMotion"],
      colorScheme: root.style.colorScheme,
    };
    applyDisplayPreferences({ ...preferences, theme: resolvedTheme });
    return () => {
      root.classList.toggle("dark", previous.dark);
      root.classList.toggle("high-contrast", previous.highContrast);
      if (previous.theme === undefined) delete root.dataset["theme"];
      else root.dataset["theme"] = previous.theme;
      if (previous.fontScale === undefined) delete root.dataset["fontScale"];
      else root.dataset["fontScale"] = previous.fontScale;
      if (previous.reducedMotion === undefined) {
        delete root.dataset["reducedMotion"];
      } else {
        root.dataset["reducedMotion"] = previous.reducedMotion;
      }
      root.style.colorScheme = previous.colorScheme;
    };
  }, [preferences, resolvedTheme]);

  useEffect(() => {
    if (!persist || persistRevision === 0) return;
    saveDisplayPreferences(preferences);
  }, [persist, persistRevision, preferences]);

  const setPreferences = useCallback(
    (
      next:
        DisplayPreferences | ((prev: DisplayPreferences) => DisplayPreferences),
    ) => {
      setPreferencesState((prev) =>
        nextDisplayPreferences(appearance, prev, { type: "set", next }),
      );
      setPersistRevision((revision) => revision + 1);
    },
    [appearance],
  );

  const updatePreferences = useCallback(
    (
      patch:
        | Partial<DisplayPreferences>
        | ((prev: DisplayPreferences) => DisplayPreferences),
    ) => {
      setPreferencesState((prev) =>
        nextDisplayPreferences(appearance, prev, { type: "update", patch }),
      );
      setPersistRevision((revision) => revision + 1);
    },
    [appearance],
  );

  const resetPreferences = useCallback(() => {
    setPreferencesState((prev) =>
      nextDisplayPreferences(appearance, prev, { type: "reset" }),
    );
    setPersistRevision((revision) => revision + 1);
  }, [appearance]);

  const changePresentation = useCallback(
    (value: unknown) => {
      const next = readPresentation(value);
      setDensity(next.density);
      updatePreferences({ theme: next.theme });
    },
    [updatePreferences],
  );

  const setPresentationTheme = useCallback(
    (theme: ThemeChoice) => {
      const next = readPresentation({
        theme,
        density: initialPresentation.density,
      });
      updatePreferences({ theme: next.theme });
    },
    [updatePreferences],
  );

  const preference = useMemo<PresentationPreference>(
    () => ({ theme: preferences.theme, density }),
    [preferences.theme, density],
  );

  const presentationValue = useMemo(
    () => ({
      preference,
      change: changePresentation,
      setTheme: setPresentationTheme,
    }),
    [preference, changePresentation, setPresentationTheme],
  );

  const displayPreferencesValue = useMemo<DisplayPreferencesContextValue>(
    () => ({
      preferences,
      resolvedTheme,
      setPreferences,
      updatePreferences,
      resetPreferences,
    }),
    [
      preferences,
      resolvedTheme,
      setPreferences,
      updatePreferences,
      resetPreferences,
    ],
  );

  const fluentTheme = useMemo(
    () =>
      resolveFluentTheme({
        appearance,
        dark,
        highContrast: preferences.highContrast,
        fontScale: preferences.fontScale,
      }),
    [appearance, dark, preferences.highContrast, preferences.fontScale],
  );

  const providerClassName = [
    "cv-theme",
    appearance === "reference" ? "cv-reference-theme" : null,
    preferences.highContrast ? "high-contrast" : null,
  ]
    .filter((token): token is string => token !== null)
    .join(" ");

  return (
    <DisplayPreferencesContext.Provider value={displayPreferencesValue}>
      <PresentationContext.Provider value={presentationValue}>
        <FluentProvider
          theme={fluentTheme}
          className={providerClassName}
          data-theme={resolvedTheme}
          data-density={preference.density}
          data-high-contrast={preferences.highContrast ? "true" : "false"}
        >
          {children}
        </FluentProvider>
      </PresentationContext.Provider>
    </DisplayPreferencesContext.Provider>
  );
}

export function StatusMessage({
  state,
  message,
}: {
  state: "idle" | "loading" | "responded" | "error";
  message: string;
}) {
  return (
    <div
      className={`status-message status-${state}`}
      role={state === "error" ? "alert" : "status"}
      aria-live="polite"
    >
      {state === "loading" ? (
        <ReloadIcon aria-hidden="true" />
      ) : state === "error" ? (
        <Cross2Icon aria-hidden="true" />
      ) : (
        <InfoCircledIcon aria-hidden="true" />
      )}
      <span>{message}</span>
    </div>
  );
}
