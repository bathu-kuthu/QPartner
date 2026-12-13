import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import * as Localization from 'expo-localization';
import AsyncStorage from '@react-native-async-storage/async-storage';

import en from '../assets/translations/en.json';
import ta from '../assets/translations/ta.json';

const resources = {
  en: { translation: en },
  ta: { translation: ta },
};

const LANGUAGE_KEY = 'user-language';

// Synchronous baseline initialization ensures SSR and first client hydration pass match identically
i18n
  .use(initReactI18next)
  .init({
    resources,
    lng: 'en',
    fallbackLng: 'en',
    interpolation: {
      escapeValue: false,
    },
  });

const hydrateSavedLanguage = async () => {
  if (typeof window === 'undefined') return;

  try {
    let savedLanguage: string | null = await AsyncStorage.getItem(LANGUAGE_KEY);

    if (!savedLanguage) {
      const locales = Localization.getLocales();
      const systemLanguage = locales[0]?.languageCode || 'en';
      savedLanguage = systemLanguage === 'ta' ? 'ta' : 'en';
    }

    if (savedLanguage && savedLanguage !== i18n.language) {
      await i18n.changeLanguage(savedLanguage);
    }
  } catch {
    // Keep default fallback language safely
  }
};

// Defer persisted locale hydration until after initial render/hydration frame
if (typeof window !== 'undefined') {
  setTimeout(() => {
    void hydrateSavedLanguage();
  }, 0);
}

export default i18n;
