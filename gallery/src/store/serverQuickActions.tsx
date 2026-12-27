import React, { createContext, useCallback, useContext, useMemo, useState } from 'react';
import { LayoutAnimation } from 'react-native';

interface ServerQuickActionsContextValue {
  open: boolean;
  setOpen: (next: boolean) => void;
  toggle: () => void;
}

const ServerQuickActionsContext = createContext<ServerQuickActionsContextValue>({
  open: false,
  setOpen: () => {},
  toggle: () => {},
});

/**
 * Shares the Server quick-actions menu state between the Server screen
 * (which renders the menu and owns the actions) and the tab bar
 * (which renders the '+' nav button that toggles it).
 */
export function ServerQuickActionsProvider({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false);

  const toggle = useCallback(() => {
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setOpen((prev) => !prev);
  }, []);

  const value = useMemo(
    () => ({ open, setOpen, toggle }),
    [open, toggle]
  );

  return (
    <ServerQuickActionsContext.Provider value={value}>
      {children}
    </ServerQuickActionsContext.Provider>
  );
}

export function useServerQuickActions(): ServerQuickActionsContextValue {
  return useContext(ServerQuickActionsContext);
}
