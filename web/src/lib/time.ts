import { useEffect, useState } from 'react';
import { dateLocale, getLang, tr } from './i18n';

export const DAY = 86_400;

/**
 * Décalage entre l'horloge de la chaîne (dernier bloc) et celle du navigateur, quand la chaîne est
 * en avance (anvil avec evm_increaseTime, horloge locale en retard). Les contrats comparent à
 * block.timestamp : les comptes à rebours et contrôles locaux utilisent donc cette horloge corrigée.
 */
let chainOffset = 0;

export function syncChainClock(blockTimestamp: number): void {
  chainOffset = Math.max(0, blockTimestamp - Math.floor(Date.now() / 1000));
}

export const nowSec = () => Math.floor(Date.now() / 1000) + chainOffset;

/** Jour UTC au sens du contrat : timestamp / 86400. */
export const utcDayIndex = (ts: number = nowSec()) => Math.floor(ts / DAY);

/** Secondes restantes avant 00:00 UTC. */
export const secondsToUtcMidnight = (ts: number = nowSec()) => DAY - (ts % DAY);

/** Vrai à moins de 60 s de part et d'autre de 00:00 UTC (résultat journalier non concluant). */
export function nearUtcMidnight(ts: number = nowSec(), windowSec = 60): boolean {
  const r = ts % DAY;
  return r < windowSec || DAY - r <= windowSec;
}

/** Horloge partagée (re-rendu toutes les `intervalMs`). */
export function useNow(intervalMs = 1000): number {
  const [now, setNow] = useState(nowSec);
  useEffect(() => {
    const id = window.setInterval(() => setNow(nowSec()), intervalMs);
    return () => window.clearInterval(id);
  }, [intervalMs]);
  return now;
}

export function formatCountdown(seconds: number): string {
  if (seconds <= 0) return tr().format.effective;
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  const mm = String(m).padStart(2, '0');
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h} h ${mm} min ${ss} s` : `${m} min ${ss} s`;
}

/** Date et heure UTC lisibles (fr : 13/11/2026 14:03:22 ; en : 13 Nov 2026, 14:03:22). */
export function formatDateTimeUtc(ts: number | bigint): string {
  const d = new Date(Number(ts) * 1000);
  return `${d.toLocaleString(dateLocale(), { timeZone: 'UTC', dateStyle: getLang() === 'fr' ? 'short' : 'medium', timeStyle: 'medium' })} UTC`;
}

/** Date longue (« 23 novembre 2026 »). */
export function formatDateLong(ts: number | bigint): string {
  return new Date(Number(ts) * 1000).toLocaleDateString(dateLocale(), { timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric' });
}

/** Convertit la valeur d'un <input type="datetime-local"> interprétée en UTC en secondes. */
export function utcInputToSeconds(value: string): number | undefined {
  if (!value) return undefined;
  const ms = Date.parse(`${value}Z`);
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : undefined;
}

export function secondsToUtcInput(ts: number): string {
  return new Date(ts * 1000).toISOString().slice(0, 16);
}
