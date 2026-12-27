// Installing the app. Chrome offers it through an event that fires once, early, so it is
// caught here at start-up and kept until the fan asks for it.
import { useSyncExternalStore } from 'react';

type InstallEvent = Event & { prompt(): Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> };

let waiting: InstallEvent | null = null;
const listeners = new Set<() => void>();

function keep(event: InstallEvent | null): void {
  waiting = event;
  for (const tell of listeners) tell();
}

export function watchForInstall(): void {
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    keep(event as InstallEvent);
  });
  window.addEventListener('appinstalled', () => keep(null));
}

const installed = (): boolean => window.matchMedia('(display-mode: standalone)').matches;
const onAppleTouch = (): boolean => /iPad|iPhone|iPod/.test(navigator.userAgent);

/** 'ready' shows a button; 'by-hand' is an iPhone, where only the Share menu can do it. */
export function useInstall(): { state: 'ready' | 'by-hand' | 'none'; install(): Promise<void> } {
  const event = useSyncExternalStore(
    (tell) => {
      listeners.add(tell);
      return () => listeners.delete(tell);
    },
    () => waiting,
  );

  return {
    state: installed() ? 'none' : event ? 'ready' : onAppleTouch() ? 'by-hand' : 'none',
    async install() {
      if (!event) return;
      await event.prompt();
      await event.userChoice;
      keep(null); // the browser lets each event be used once
    },
  };
}
