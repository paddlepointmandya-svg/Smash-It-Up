import { type ReactNode, createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { track } from "./analytics";
import { type Copy, en } from "./copy.en";

export type Lang = "en" | "kn";
const KEY = "siu.lang";

interface LangState {
  lang: Lang;
  t: Copy;
  setLang: (l: Lang) => void;
}

const LangContext = createContext<LangState>({ lang: "en", t: en, setLang: () => undefined });

function stored(): Lang {
  try {
    return localStorage.getItem(KEY) === "kn" ? "kn" : "en";
  } catch {
    return "en"; // storage can be unavailable (private mode, embedded views)
  }
}

// Kannada text and font download only for people who choose Kannada (keeps the main bundle lean).
let knCopy: Copy | null = null;
let knPromise: Promise<Copy> | null = null;
function loadKannadaCopy(): Promise<Copy> {
  knPromise ??= import("./copy.kn").then((m) => (knCopy = m.kn));
  return knPromise;
}

let kannadaFont: Promise<unknown> | null = null;
/** The Kannada font only downloads for people who switch to Kannada. */
function loadKannadaFont(): void {
  kannadaFont ??= Promise.all([
    import("@fontsource/noto-sans-kannada/400.css"),
    import("@fontsource/noto-sans-kannada/600.css"),
    import("@fontsource/noto-sans-kannada/800.css"),
  ]).catch(() => undefined);
}

export function LangProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(stored);
  const [kn, setKn] = useState<Copy | null>(knCopy);
  const active: Lang = lang === "kn" && kn ? "kn" : "en";

  useEffect(() => {
    if (lang !== "kn") return;
    loadKannadaFont();
    if (!kn)
      loadKannadaCopy()
        .then(setKn)
        .catch(() => setLangState("en"));
  }, [lang, kn]);

  useEffect(() => {
    document.documentElement.lang = active === "kn" ? "kn-IN" : "en-IN";
  }, [active]);

  const setLang = useCallback((l: Lang) => {
    setLangState(l);
    track("language_switch", { lang: l });
    try {
      localStorage.setItem(KEY, l);
    } catch {
      /* the choice still applies for this visit */
    }
  }, []);

  const value = useMemo(() => ({ lang: active, t: active === "kn" && kn ? kn : en, setLang }), [active, kn, setLang]);
  return <LangContext.Provider value={value}>{children}</LangContext.Provider>;
}

export function useCopy(): LangState {
  return useContext(LangContext);
}
