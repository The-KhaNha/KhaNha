import { createContext, useContext } from 'react';

/**
 * The IANA zone of the store a screen is about (the menu, cart, checkout and order pages provide it), so its moments
 * (pickup, cut-off, the cancel window) read as the café's own text does on a phone set to another zone (TODO 36).
 * Undefined outside such a screen: the device's zone, as before.
 */
const StoreTimeZone = createContext<string | undefined>(undefined);

export const StoreTimeZoneProvider = StoreTimeZone.Provider;

export const useStoreZone = (): string | undefined => useContext(StoreTimeZone);
