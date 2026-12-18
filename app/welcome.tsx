import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useSignIn } from '@/components/auth/useSignIn';
import { Colors } from '@/constants/Colors';
import { Config } from '@/constants/Config';
import { availableMethods, signInWithApple, signInWithGoogle, type AuthMethods } from '@/lib/auth';

type Icon = React.ComponentProps<typeof MaterialCommunityIcons>['name'];

function AuthButton({
  icon,
  label,
  onPress,
  variant,
  loading,
  disabled,
}: {
  icon: Icon;
  label: string;
  onPress: () => void;
  variant: 'white' | 'outline' | 'accent';
  loading?: boolean;
  disabled?: boolean;
}) {
  const fg = variant === 'outline' ? Colors.text : '#000000';
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => [
        styles.btn,
        variant === 'white' && styles.btnWhite,
        variant === 'outline' && styles.btnOutline,
        variant === 'accent' && styles.btnAccent,
        (pressed || disabled) && { opacity: pressed ? 0.75 : 0.5 },
      ]}
    >
      <View style={styles.btnIcon}>
        {loading ? <ActivityIndicator color={fg} /> : <MaterialCommunityIcons name={icon} size={22} color={fg} />}
      </View>
      <Text style={[styles.btnText, { color: fg }]}>{label}</Text>
      <View style={styles.btnIcon} />
    </Pressable>
  );
}

export default function Welcome() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { busy, run, skip, from } = useSignIn();
  const [methods, setMethods] = useState<AuthMethods | null>(null);

  useEffect(() => {
    availableMethods()
      .then(setMethods)
      .catch(() => setMethods({ apple: false, google: false, email: false }));
  }, []);

  const any = methods && (methods.apple || methods.google || methods.email);

  return (
    <View style={[styles.screen, { paddingTop: insets.top + 12, paddingBottom: insets.bottom + 16 }]}>
      {from === 'settings' ? (
        <Pressable onPress={() => router.back()} hitSlop={12} style={styles.close} accessibilityLabel="Close">
          <MaterialCommunityIcons name="close" size={26} color={Colors.text} />
        </Pressable>
      ) : null}

      <View style={styles.block}>
        <View style={styles.top}>
          <View style={styles.logo}>
            <Text style={styles.logoText}>Ω</Text>
          </View>
          <Text style={styles.title}>{from === 'settings' ? 'Sign in to Omega' : 'Welcome to Omega'}</Text>
          <Text style={styles.subtitle}>Track crypto and stocks in one place, with live prices and real profit and loss.</Text>

          <View style={styles.perks}>
            {[
              ['cloud-check-outline', 'Your portfolio backed up and synced'],
              ['cellphone-link', 'Same portfolio on all your devices'],
              ['shield-lock-outline', 'Tracking only: never connects to your accounts'],
            ].map(([icon, text]) => (
              <View key={text} style={styles.perk}>
                <MaterialCommunityIcons name={icon as Icon} size={20} color={Colors.accent} />
                <Text style={styles.perkText}>{text}</Text>
              </View>
            ))}
          </View>
        </View>

        <View style={styles.bottom}>
          {methods === null ? (
            <ActivityIndicator color={Colors.accent} style={{ marginVertical: 24 }} />
          ) : (
            <>
              {methods.apple ? (
                <AuthButton
                  icon="apple"
                  label="Continue with Apple"
                  variant="white"
                  loading={busy === 'apple'}
                  disabled={Boolean(busy)}
                  onPress={() => run('apple', signInWithApple)}
                />
              ) : null}
              {methods.google ? (
                <AuthButton
                  icon="google"
                  label="Continue with Google"
                  variant="outline"
                  loading={busy === 'google'}
                  disabled={Boolean(busy)}
                  onPress={() => run('google', signInWithGoogle)}
                />
              ) : null}
              {methods.email ? (
                <AuthButton
                  icon="email-outline"
                  label="Continue with email"
                  variant="accent"
                  disabled={Boolean(busy)}
                  onPress={() =>
                    router.push({ pathname: '/auth/email', params: from ? { from } : {} })
                  }
                />
              ) : null}
              {!any ? (
                <Text style={styles.unavailable}>
                  Sign-in is not available right now. You can use Omega without an account and sign in later from Settings.
                </Text>
              ) : null}
            </>
          )}

          {from !== 'settings' ? (
            <Pressable onPress={skip} disabled={Boolean(busy)} hitSlop={8} style={styles.skip} accessibilityRole="button">
              <Text style={styles.skipText}>Continue without account</Text>
            </Pressable>
          ) : null}

          <Text style={styles.legal}>
            By continuing, you agree to the{' '}
            <Text style={styles.link} onPress={() => Linking.openURL(Config.termsUrl)}>
              Terms
            </Text>{' '}
            and{' '}
            <Text style={styles.link} onPress={() => Linking.openURL(Config.privacyUrl)}>
              Privacy Policy
            </Text>
            .
          </Text>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  // Content and buttons form one block, centred slightly above the middle,
  // so tall iPhones don't get large empty gaps between them.
  screen: { flex: 1, backgroundColor: Colors.background, paddingHorizontal: 24, justifyContent: 'center' },
  block: { marginTop: -24, gap: 40 },
  close: { position: 'absolute', top: 56, right: 20, zIndex: 2 },
  top: { alignItems: 'center' },
  logo: {
    width: 76,
    height: 76,
    borderRadius: 38,
    backgroundColor: Colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 22,
  },
  logoText: { color: Colors.background, fontSize: 42, fontWeight: '900' },
  title: { color: Colors.text, fontSize: 30, fontWeight: '800', textAlign: 'center' },
  subtitle: { color: Colors.textSecondary, fontSize: 16, lineHeight: 22, textAlign: 'center', marginTop: 10 },
  perks: { marginTop: 28, gap: 14, alignSelf: 'stretch', paddingHorizontal: 8 },
  perk: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  perkText: { color: Colors.text, fontSize: 15, flex: 1 },

  bottom: { gap: 12 },
  btn: {
    height: 54,
    borderRadius: 27,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 18,
  },
  btnWhite: { backgroundColor: '#FFFFFF' },
  btnOutline: { borderWidth: 1.5, borderColor: 'rgba(255,255,255,0.35)', backgroundColor: '#17171C' },
  btnAccent: { backgroundColor: Colors.accent },
  btnIcon: { width: 26, alignItems: 'center' },
  btnText: { flex: 1, textAlign: 'center', fontSize: 17, fontWeight: '700' },
  unavailable: { color: Colors.textSecondary, fontSize: 14, lineHeight: 20, textAlign: 'center' },
  skip: { alignSelf: 'center', paddingVertical: 8 },
  skipText: { color: Colors.text, fontSize: 16, fontWeight: '700', textDecorationLine: 'underline' },
  legal: { color: Colors.textTertiary, fontSize: 12, lineHeight: 17, textAlign: 'center' },
  link: { color: Colors.textSecondary, textDecorationLine: 'underline' },
});
