import en from "@/shared/i18n/locales/en.json";
let language: "vi" | "en" = "vi";
export function setContentLanguage(value?: string) {
  language = value === "en" ? "en" : "vi";
}
export function contentText(value: string) {
  return language === "en"
    ? (en as Record<string, string>)[value] || value
    : value;
}
