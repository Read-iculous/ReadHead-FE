import i18n from "i18next";
import { initReactI18next, useTranslation } from "react-i18next";
import vi from "./locales/vi.json";
import en from "./locales/en.json";
void i18n.use(initReactI18next).init({
  resources: { vi: { translation: vi }, en: { translation: en } },
  lng: "vi",
  fallbackLng: "en",
  keySeparator: false,
  nsSeparator: false,
  interpolation: { escapeValue: false },
  initAsync: false,
});
export function translate(
  text: string,
  values: Record<string, string | number> = {},
) {
  return i18n.t(text, { defaultValue: text, ...values });
}
export function useInterfaceLanguage() {
  return useTranslation().i18n.language;
}
export function setInterfaceLanguage(language: string) {
  const supported = language === "en" ? "en" : "vi";
  document.documentElement.lang = supported;
  void i18n.changeLanguage(supported);
}
export default i18n;
