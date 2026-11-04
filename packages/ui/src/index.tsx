"use client";

import { FluentProvider } from "@fluentui/react-provider";
import { Button } from "@fluentui/react-button";
import { Text } from "@fluentui/react-text";
import { webDarkTheme, webLightTheme } from "@fluentui/react-theme";
import {
  createContext,
  useContext,
  useEffect,
  useState,
  type PropsWithChildren,
} from "react";
import { Cross2Icon, InfoCircledIcon, ReloadIcon } from "@radix-ui/react-icons";
import {
  initialPresentation,
  readPresentation,
  type PresentationPreference,
} from "./presentation";

export { Button, Text };
export * from "./controls";
export * from "./presentation";

const PresentationContext = createContext<{
  preference: PresentationPreference;
  change: (value: unknown) => void;
} | null>(null);

export function usePresentation() {
  const context = useContext(PresentationContext);
  if (!context) throw new Error("UI_PROVIDER_REQUIRED");
  return context;
}

export function UIProvider({
  children,
  appearance = "default",
}: PropsWithChildren<{ appearance?: "default" | "reference" }>) {
  const [preference, setPreference] = useState(initialPresentation);
  const [systemDark, setSystemDark] = useState(false);
  useEffect(() => {
    const preference = window.matchMedia("(prefers-color-scheme: dark)");
    const update = () => {
      setSystemDark(preference.matches);
    };
    update();
    preference.addEventListener("change", update);
    return () => {
      preference.removeEventListener("change", update);
    };
  }, []);
  const dark =
    appearance !== "reference" &&
    (preference.theme === "system" ? systemDark : preference.theme === "dark");
  const theme = dark
    ? webDarkTheme
    : { ...webLightTheme, colorNeutralBackground1: "#fcfcfd" };
  return (
    <PresentationContext.Provider
      value={{
        preference,
        change: (value) => {
          setPreference(readPresentation(value));
        },
      }}
    >
      <FluentProvider
        theme={{
          ...theme,
          fontFamilyBase:
            appearance === "reference"
              ? '"Inter", sans-serif'
              : '"CV System", "Segoe UI", Arial, sans-serif',
          ...(appearance === "reference"
            ? {
                colorNeutralBackground1: "rgb(253, 253, 255)",
                colorBrandBackground: "#003eb8",
                colorBrandBackgroundHover: "#0032a0",
                colorCompoundBrandStroke: "#003eb8",
                colorCompoundBrandForeground1: "#003eb8",
                borderRadiusMedium: "12px",
              }
            : {}),
        }}
        className={
          appearance === "reference"
            ? "cv-theme cv-reference-theme"
            : "cv-theme"
        }
        data-theme={dark ? "dark" : "light"}
        data-density={preference.density}
      >
        {children}
      </FluentProvider>
    </PresentationContext.Provider>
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
