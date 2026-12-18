import { useState } from 'react';
import { Alert } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';

import { setOnboarded, SignInCancelled, type Account } from '@/lib/auth';
import { usePortfolioStore } from '@/store/portfolioStore';

/** Runs a sign-in, syncs the portfolio, then leaves the sign-in screens. */
export function useSignIn() {
  const router = useRouter();
  const { from } = useLocalSearchParams<{ from?: string }>();
  const [busy, setBusy] = useState<string | null>(null);

  const leave = () => {
    if (from === 'settings') {
      router.dismissTo('/(tabs)/settings');
    } else {
      router.replace('/(tabs)');
    }
  };

  const run = async (method: string, fn: () => Promise<Account>) => {
    if (busy) return;
    setBusy(method);
    try {
      await fn();
      const store = usePortfolioStore.getState();
      await store.sync().catch(() => {});
      await store.load();
      leave();
    } catch (e) {
      if (!(e instanceof SignInCancelled)) {
        Alert.alert('Could not sign in', e instanceof Error ? e.message : 'Try again.');
      }
    } finally {
      setBusy(null);
    }
  };

  const skip = async () => {
    await setOnboarded().catch(() => {});
    leave();
  };

  return { busy, run, skip, from };
}
