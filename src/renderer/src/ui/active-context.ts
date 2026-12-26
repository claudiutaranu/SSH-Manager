import { createContext } from 'react';

/**
 * False while the vault is locked. An open <dialog> blocks the rest of the page even when it is
 * hidden, so without this the password field behind it could not be used.
 */
export const ActiveContext = createContext(true);
