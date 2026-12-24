import React, { createContext, useContext } from 'react';
import { t as translate } from './i18n.mjs';

const I18nContext = createContext({
  lang: 'zh',
  setLang: () => {},
  tr: (key, vars) => translate('zh', key, vars),
});

export function I18nProvider({ lang, setLang, children }) {
  const tr = (key, vars) => translate(lang, key, vars);
  return <I18nContext.Provider value={{ lang, setLang, tr }}>{children}</I18nContext.Provider>;
}

export function useI18n() {
  return useContext(I18nContext);
}
