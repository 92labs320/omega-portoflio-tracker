import { useEffect } from 'react';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';

import { AppLock } from '@/components/AppLock';
import { Colors } from '@/constants/Colors';
import { checkSession } from '@/lib/auth';
import { isSyncEnabled } from '@/lib/sync';
import { useOtaUpdates } from '@/hooks/useOtaUpdates';
import { useCurrencyStore } from '@/store/currencyStore';
import { usePortfolioStore } from '@/store/portfolioStore';
import { usePrefsStore } from '@/store/prefsStore';
import { useWatchlistStore } from '@/store/watchlistStore';

/** Show an error screen with a retry button instead of closing the app on a render error. */
export { ErrorBoundary } from 'expo-router';

export default function RootLayout() {
  useOtaUpdates();
  const load = usePortfolioStore((s) => s.load);
  const sync = usePortfolioStore((s) => s.sync);

  useEffect(() => {
    (async () => {
      useWatchlistStore.getState().load().catch(() => {});
      try {
        await load();
      } catch (e) {
        console.warn('Failed to open local database', e);
        return;
      }
      useCurrencyStore.getState().load().catch(() => {});
      usePrefsStore.getState().load().catch(() => {});
      await checkSession().catch(() => {});
      if (await isSyncEnabled().catch(() => false)) {
        sync().catch(() => {});
      }
    })();
  }, [load, sync]);

  return (
    <>
      <StatusBar style="light" />
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: Colors.background },
        }}
      >
        <Stack.Screen name="index" options={{ animation: 'fade' }} />
        <Stack.Screen name="(tabs)" options={{ animation: 'fade' }} />
        <Stack.Screen name="add-transaction" options={{ presentation: 'modal' }} />
        <Stack.Screen name="asset/[key]" />
        <Stack.Screen name="import" options={{ presentation: 'modal' }} />
        <Stack.Screen name="preferences" />
        <Stack.Screen name="welcome" options={{ animation: 'fade', gestureEnabled: false }} />
        <Stack.Screen name="auth/email" />
      </Stack>
      <AppLock />
    </>
  );
}
