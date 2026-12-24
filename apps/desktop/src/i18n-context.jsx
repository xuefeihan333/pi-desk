import React, { createContext, useCallback, useContext, useMemo } from 'react';
import { t as translate } from './i18n.mjs';

const I18nContext = createContext({
  lang: 'zh',
  setLang: () => {},
  tr: (key, vars) => translate('zh', key, vars),
});

export function I18nProvider({ lang, setLang, children }) {
  const tr = useCallback((key, vars) => translate(lang, key, vars), [lang]);
  const value = useMemo(() => ({ lang, setLang, tr }), [lang, setLang, tr]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n() {
  return useContext(I18nContext);
}
