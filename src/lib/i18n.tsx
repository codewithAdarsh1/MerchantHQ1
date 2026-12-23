import { createContext, useContext, useEffect, useState, type ReactNode } from "react";

export type AppLanguage = "en" | "ne";

const STORAGE_KEY = "merchanthq_lang";

interface LanguageContextValue {
    lang: AppLanguage;
    setLang: (lang: AppLanguage) => void;
    toggleLang: () => void;
    t: (en: string, ne: string) => string;
}

const LanguageContext = createContext<LanguageContextValue>({
    lang: "en",
    setLang: () => {},
    toggleLang: () => {},
    t: (en) => en,
});

function readInitialLanguage(): AppLanguage {
    if (typeof window === "undefined") return "en";
    const stored = window.localStorage.getItem(STORAGE_KEY);
    return stored === "ne" ? "ne" : "en";
}

export function LanguageProvider({ children }: { children: ReactNode }) {
    const [lang, setLangState] = useState<AppLanguage>(readInitialLanguage);

    useEffect(() => {
        try {
            window.localStorage.setItem(STORAGE_KEY, lang);
            document.documentElement.lang = lang === "ne" ? "ne" : "en";
        } catch {
            // ignore storage errors
        }
    }, [lang]);

    const setLang = (next: AppLanguage) => setLangState(next);
    const toggleLang = () => setLangState((prev) => (prev === "en" ? "ne" : "en"));
    const t = (en: string, ne: string) => (lang === "ne" ? ne : en);

    return (
        <LanguageContext.Provider value={{ lang, setLang, toggleLang, t }}>
            {children}
        </LanguageContext.Provider>
    );
}

export function useAppLanguage() {
    return useContext(LanguageContext);
}
