import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { getAddress, type Address, type WalletClient } from 'viem';
import { getInjectedProvider, makeWalletClient, switchOrAddNetwork } from './clients';
import { config } from './config';
import { decodeError } from './errors';
import { tr } from './i18n';

interface WalletState {
  hasProvider: boolean;
  account?: Address;
  chainId?: number;
  wallet?: WalletClient;
  wrongNetwork: boolean;
  connecting: boolean;
  error?: string;
  connect: () => Promise<void>;
  disconnect: () => void;
  switchNetwork: () => Promise<void>;
}

const WalletContext = createContext<WalletState | undefined>(undefined);

export function WalletProvider({ children }: { children: ReactNode }) {
  const provider = getInjectedProvider();
  const [account, setAccount] = useState<Address>();
  const [chainId, setChainId] = useState<number>();
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string>();

  const wallet = useMemo(() => (provider ? makeWalletClient(provider) : undefined), [provider]);

  useEffect(() => {
    if (!provider) return;
    let cancelled = false;
    // Reprise silencieuse si le site est déjà autorisé.
    provider
      .request({ method: 'eth_accounts' })
      .then((accounts) => {
        if (!cancelled && accounts[0]) setAccount(getAddress(accounts[0]));
      })
      .catch(() => undefined);
    provider
      .request({ method: 'eth_chainId' })
      .then((id) => {
        if (!cancelled) setChainId(Number(id));
      })
      .catch(() => undefined);
    const onAccounts = (accounts: string[]) => setAccount(accounts[0] ? getAddress(accounts[0]) : undefined);
    const onChain = (id: string) => setChainId(Number(id));
    provider.on('accountsChanged', onAccounts);
    provider.on('chainChanged', onChain);
    return () => {
      cancelled = true;
      provider.removeListener('accountsChanged', onAccounts);
      provider.removeListener('chainChanged', onChain);
    };
  }, [provider]);

  const connect = useCallback(async () => {
    if (!provider) {
      setError(tr().app.noWallet);
      return;
    }
    setConnecting(true);
    setError(undefined);
    try {
      const accounts = await provider.request({ method: 'eth_requestAccounts' });
      setAccount(accounts[0] ? getAddress(accounts[0]) : undefined);
      setChainId(Number(await provider.request({ method: 'eth_chainId' })));
    } catch (err) {
      setError(decodeError(err).message);
    } finally {
      setConnecting(false);
    }
  }, [provider]);

  const disconnect = useCallback(() => setAccount(undefined), []);

  const switchNetwork = useCallback(async () => {
    if (!provider) return;
    setError(undefined);
    try {
      await switchOrAddNetwork(provider);
      setChainId(Number(await provider.request({ method: 'eth_chainId' })));
    } catch (err) {
      setError(decodeError(err).message);
    }
  }, [provider]);

  const value: WalletState = {
    hasProvider: Boolean(provider),
    account,
    chainId,
    wallet,
    wrongNetwork: Boolean(account) && chainId !== undefined && chainId !== config.chainId,
    connecting,
    error,
    connect,
    disconnect,
    switchNetwork,
  };
  return <WalletContext.Provider value={value}>{children}</WalletContext.Provider>;
}

export function useWallet(): WalletState {
  const ctx = useContext(WalletContext);
  if (!ctx) throw new Error('useWallet doit être utilisé dans <WalletProvider>');
  return ctx;
}
