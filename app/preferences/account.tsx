import React, { useCallback, useState } from 'react';
import { ActivityIndicator, Alert } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';

import { Group, NavRow, SettingsPage } from '@/components/settings/SettingsUI';
import { Colors } from '@/constants/Colors';
import { deleteAccount, getAccount, signOut, type Account } from '@/lib/auth';
import { formatDateTime } from '@/lib/format';
import { getLastSync, syncNow } from '@/lib/sync';
import { usePortfolioStore } from '@/store/portfolioStore';

const PROVIDER_LABEL: Record<string, string> = { apple: 'Apple', google: 'Google', email: 'Email' };

export default function AccountSettings() {
  const router = useRouter();
  const load = usePortfolioStore((s) => s.load);
  const reset = usePortfolioStore((s) => s.reset);
  const sync = usePortfolioStore((s) => s.sync);
  const syncError = usePortfolioStore((s) => s.syncError);
  const [account, setAccount] = useState<Account | null>(null);
  const [lastSync, setLastSync] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const acc = await getAccount();
    if (!acc) {
      router.back();
      return;
    }
    setAccount(acc);
    setLastSync(await getLastSync());
  }, [router]);
  useFocusEffect(
    useCallback(() => {
      refresh().catch(() => {});
    }, [refresh]),
  );

  const afterLeave = async () => {
    reset();
    await load();
    router.back();
  };

  const runSync = async () => {
    setBusy('sync');
    try {
      await sync();
    } catch (e) {
      Alert.alert('Sync failed', e instanceof Error ? e.message : 'Try again later.');
    } finally {
      setLastSync(await getLastSync());
      setBusy(null);
    }
  };

  const doSignOut = async (force: boolean) => {
    setBusy('signout');
    try {
      if (!force) await syncNow();
      await signOut();
      await afterLeave();
    } catch {
      Alert.alert(
        'Could not sync before signing out',
        'Changes made on this iPhone since the last sync will be lost if you sign out now.',
        [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Sign out anyway', style: 'destructive', onPress: () => doSignOut(true) },
        ],
      );
    } finally {
      setBusy(null);
    }
  };

  const confirmSignOut = () =>
    Alert.alert(
      'Sign out?',
      'Your portfolio stays saved in your account and is removed from this iPhone. Sign in again to get it back.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Sign out', style: 'destructive', onPress: () => doSignOut(false) },
      ],
    );

  const confirmDelete = () =>
    Alert.alert(
      'Delete your account?',
      'Your account and every transaction saved in it will be permanently deleted, on our server and on this iPhone. This cannot be undone. Export a CSV first if you want a copy.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete account',
          style: 'destructive',
          onPress: async () => {
            setBusy('delete');
            try {
              await deleteAccount();
              await afterLeave();
              Alert.alert('Account deleted', 'Your account and its data have been deleted.');
            } catch (e) {
              Alert.alert('Could not delete the account', e instanceof Error ? e.message : 'Try again later.');
            } finally {
              setBusy(null);
            }
          },
        },
      ],
    );

  const spinner = (key: string) => (busy === key ? <ActivityIndicator color={Colors.accent} /> : undefined);

  return (
    <SettingsPage title="Account">
      <Group title="Signed in">
        <NavRow
          icon="account-circle-outline"
          label={account?.email || 'Omega account'}
          detail={account ? `With ${PROVIDER_LABEL[account.provider] ?? 'your account'}` : undefined}
        />
      </Group>

      <Group
        title="Sync"
        footer="Your portfolio syncs automatically with your account after every change and when the app opens."
      >
        <NavRow
          icon="cloud-check-outline"
          label="Synced with your account"
          detail={syncError ? `Last attempt failed · ${syncError}` : `Last sync: ${formatDateTime(lastSync)}`}
        />
        <NavRow
          icon="cloud-sync-outline"
          label="Sync now"
          onPress={busy ? undefined : runSync}
          right={spinner('sync')}
        />
      </Group>

      <Group>
        <NavRow icon="logout" label="Sign out" onPress={busy ? undefined : confirmSignOut} right={spinner('signout')} />
      </Group>

      <Group footer="Deletes your account and all of its data permanently.">
        <NavRow
          icon="account-remove-outline"
          label="Delete account"
          destructive
          onPress={busy ? undefined : confirmDelete}
          right={spinner('delete')}
        />
      </Group>
    </SettingsPage>
  );
}
