'use client';

import React, { createContext, useContext, useEffect, useState } from 'react';

interface NavContextValue {
  isNavOpen: boolean;
  isNavReady: boolean;
  openNav: () => void;
  closeNav: () => void;
  toggleNav: () => void;
}

const NavContext = createContext<NavContextValue | null>(null);

export function NavProvider({ children }: { children: React.ReactNode }): JSX.Element {
  const [isNavOpen, setIsNavOpen] = useState(true);
  const [isNavReady, setIsNavReady] = useState(false);

  useEffect(() => {
    const desktop = window.matchMedia('(min-width: 768px)');
    const syncNavigation = (): void => { setIsNavOpen(desktop.matches); setIsNavReady(true); };
    syncNavigation();
    desktop.addEventListener('change', syncNavigation);
    return () => desktop.removeEventListener('change', syncNavigation);
  }, []);

  const openNav = (): void => setIsNavOpen(true);
  const closeNav = (): void => setIsNavOpen(false);
  const toggleNav = (): void => setIsNavOpen((current) => !current);

  return <NavContext.Provider value={{ isNavOpen, isNavReady, openNav, closeNav, toggleNav }}>{children}</NavContext.Provider>;
}

export function useNav(): NavContextValue {
  const context = useContext(NavContext);

  if (!context) {
    throw new Error('useNav must be used within a NavProvider.');
  }

  return context;
}