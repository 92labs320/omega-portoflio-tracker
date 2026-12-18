import React, { useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useSignIn } from '@/components/auth/useSignIn';
import { Colors } from '@/constants/Colors';
import { sendEmailCode, verifyEmailCode } from '@/lib/auth';

export default function EmailSignIn() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { busy, run } = useSignIn();
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [step, setStep] = useState<'email' | 'code'>('email');
  const [sending, setSending] = useState(false);
  const codeRef = useRef<TextInput>(null);

  const validEmail = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim());

  const send = async () => {
    if (!validEmail || sending) return;
    setSending(true);
    try {
      await sendEmailCode(email.trim());
      setStep('code');
      setCode('');
      setTimeout(() => codeRef.current?.focus(), 250);
    } catch (e) {
      Alert.alert('Could not send the code', e instanceof Error ? e.message : 'Try again.');
    } finally {
      setSending(false);
    }
  };

  const verify = (value = code) => {
    if (value.length !== 6) return;
    run('email', () => verifyEmailCode(email.trim(), value));
  };

  const loading = sending || busy === 'email';

  return (
    <KeyboardAvoidingView
      style={[styles.screen, { paddingTop: insets.top + 8 }]}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <Pressable
        onPress={() => (step === 'code' ? setStep('email') : router.back())}
        hitSlop={12}
        accessibilityLabel="Back"
        style={styles.back}
      >
        <MaterialCommunityIcons name="arrow-left" size={26} color={Colors.text} />
      </Pressable>

      {step === 'email' ? (
        <View style={styles.body}>
          <Text style={styles.title}>Continue with email</Text>
          <Text style={styles.subtitle}>We’ll send you a 6-digit code. No password to remember.</Text>
          <TextInput
            value={email}
            onChangeText={setEmail}
            placeholder="you@example.com"
            placeholderTextColor={Colors.textTertiary}
            keyboardType="email-address"
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="email"
            textContentType="emailAddress"
            returnKeyType="send"
            onSubmitEditing={send}
            autoFocus
            style={styles.input}
          />
          <Pressable
            onPress={send}
            disabled={!validEmail || loading}
            style={[styles.primary, (!validEmail || loading) && { opacity: 0.45 }]}
            accessibilityRole="button"
          >
            {loading ? <ActivityIndicator color="#000" /> : <Text style={styles.primaryText}>Send code</Text>}
          </Pressable>
        </View>
      ) : (
        <View style={styles.body}>
          <Text style={styles.title}>Check your email</Text>
          <Text style={styles.subtitle}>
            Enter the code sent to <Text style={{ color: Colors.text, fontWeight: '700' }}>{email.trim()}</Text>. It
            expires in 10 minutes.
          </Text>
          <TextInput
            ref={codeRef}
            value={code}
            onChangeText={(v) => {
              const digits = v.replace(/\D/g, '').slice(0, 6);
              setCode(digits);
              if (digits.length === 6) verify(digits);
            }}
            placeholder="000000"
            placeholderTextColor={Colors.textTertiary}
            keyboardType="number-pad"
            textContentType="oneTimeCode"
            autoComplete="one-time-code"
            maxLength={6}
            style={[styles.input, styles.codeInput]}
          />
          <Pressable
            onPress={() => verify()}
            disabled={code.length !== 6 || loading}
            style={[styles.primary, (code.length !== 6 || loading) && { opacity: 0.45 }]}
            accessibilityRole="button"
          >
            {loading ? <ActivityIndicator color="#000" /> : <Text style={styles.primaryText}>Continue</Text>}
          </Pressable>
          <Pressable onPress={send} disabled={loading} hitSlop={8} style={styles.resend}>
            <Text style={styles.resendText}>Send a new code</Text>
          </Pressable>
          <Text style={styles.hint}>Can’t find it? Check your spam or junk folder.</Text>
        </View>
      )}
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: Colors.background, paddingHorizontal: 24 },
  back: { paddingVertical: 10, alignSelf: 'flex-start' },
  body: { marginTop: 24 },
  title: { color: Colors.text, fontSize: 28, fontWeight: '800' },
  subtitle: { color: Colors.textSecondary, fontSize: 16, lineHeight: 22, marginTop: 10 },
  input: {
    marginTop: 28,
    height: 56,
    borderRadius: 14,
    backgroundColor: '#17171C',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
    color: Colors.text,
    fontSize: 17,
    paddingHorizontal: 16,
  },
  codeInput: { fontSize: 28, letterSpacing: 10, textAlign: 'center', fontWeight: '800' },
  primary: {
    marginTop: 18,
    height: 54,
    borderRadius: 27,
    backgroundColor: Colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryText: { color: '#000', fontSize: 17, fontWeight: '800' },
  resend: { alignSelf: 'center', marginTop: 20 },
  resendText: { color: Colors.accent, fontSize: 15, fontWeight: '700' },
  hint: { color: Colors.textTertiary, fontSize: 13, textAlign: 'center', marginTop: 10 },
});
