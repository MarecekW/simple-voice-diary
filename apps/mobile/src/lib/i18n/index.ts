// Intl polyfills for React Native (Hermes lacks plural rules). Must be imported first.
import "@formatjs/intl-locale/polyfill-force";
import "@formatjs/intl-pluralrules/polyfill-force";
import "@formatjs/intl-pluralrules/locale-data/en.js";

import * as Localization from "expo-localization";
import i18n from "i18next";
import ICU from "i18next-icu";
import { initReactI18next } from "react-i18next";

import { defaultLanguage, pickLanguage, resources } from "./resources";

void i18n
  .use(ICU)
  .use(initReactI18next)
  .init({
    resources,
    lng: pickLanguage(Localization.getLocales().map((l) => l.languageTag)),
    fallbackLng: defaultLanguage,
    interpolation: { escapeValue: false },
  });
