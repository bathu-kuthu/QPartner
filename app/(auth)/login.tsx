import React, { useState } from 'react';
import {
    View, Text, TextInput, TouchableOpacity, StyleSheet,
    KeyboardAvoidingView, Platform, ScrollView, ActivityIndicator, Alert,
} from 'react-native';
import { router } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Feather } from '@expo/vector-icons';
import { colors, Fonts } from '@/constants/colors';
import { AuthService } from '@/services/auth.service';
import { useTranslation } from 'react-i18next';
import AsyncStorage from '@react-native-async-storage/async-storage';

export default function LoginScreen() {
    const insets = useSafeAreaInsets();
    const { t, i18n } = useTranslation();
    const [phone, setPhone] = useState('');
    const [loading, setLoading] = useState(false);
    const [inlineError, setInlineError] = useState<string | null>(null);

    const toggleLanguage = async () => {
        const newLang = i18n.language === 'en' ? 'ta' : 'en';
        await i18n.changeLanguage(newLang);
        await AsyncStorage.setItem('user-language', newLang);
    };

    const handleSendOTP = async () => {
        setInlineError(null);
        const cleaned = phone.replace(/\D/g, '');
        if (cleaned.length < 10 || !/^[6-9]\d{9}$/.test(cleaned.slice(-10))) {
            const msg = t('common.invalidPhone');
            setInlineError(msg);
            if (Platform.OS !== 'web') Alert.alert(t('common.error'), msg);
            return;
        }

        const formattedPhone = cleaned.startsWith('91') && cleaned.length === 12
            ? `+${cleaned}`
            : `+91${cleaned.slice(-10)}`;

        setLoading(true);
        try {
            await AuthService.sendOTP(formattedPhone);
            router.push(`/otp?phone=${encodeURIComponent(formattedPhone)}`);
        } catch (e: any) {
            const msg = e?.message ?? t('common.error');
            setInlineError(msg);
            if (Platform.OS !== 'web') Alert.alert(t('common.error'), msg);
        } finally {
            setLoading(false);
        }
    };

    return (
        <KeyboardAvoidingView
            style={styles.flex}
            behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
            <ScrollView
                contentContainerStyle={[
                    styles.container,
                    { paddingTop: insets.top + 20, paddingBottom: insets.bottom + 20 },
                ]}
                keyboardShouldPersistTaps="handled"
            >
                <View style={styles.inner}>
                    {/* Language Toggle */}
                    <TouchableOpacity
                        style={[styles.langToggle, { top: Math.max(insets.top, 8) }]}
                        onPress={toggleLanguage}
                        activeOpacity={0.7}
                        accessibilityRole="button"
                        accessibilityLabel={i18n.language === 'en' ? 'Switch language to Tamil' : 'Switch language to English'}
                    >
                        <Feather name="globe" size={16} color={colors.white} />
                        <Text style={styles.langText}>{i18n.language === 'en' ? 'தமிழ்' : 'English'}</Text>
                    </TouchableOpacity>

                    {/* Header */}
                    <View style={styles.header}>
                        <View style={styles.logoContainer}>
                            <Feather name="truck" size={36} color={colors.white} />
                        </View>
                        <Text style={styles.appName}>{t('common.appName')}</Text>
                        <Text style={styles.tagline}>{t('common.tagline')}</Text>
                    </View>

                    {/* Card */}
                    <View style={styles.card}>
                        <View style={styles.partnerPill}>
                            <View style={styles.partnerDot} />
                            <Text style={styles.partnerPillText}>DRIVER & DELIVERY PARTNER</Text>
                        </View>
                        <Text style={styles.title}>{t('login.welcome')}</Text>
                        <Text style={styles.subtitle}>{t('login.subtitle')}</Text>

                        <View style={[styles.inputContainer, inlineError ? styles.inputErrorBorder : null]}>
                            <View style={styles.prefixBox}>
                                <Text style={styles.prefix}>🇮🇳 +91</Text>
                            </View>
                            <TextInput
                                style={styles.input}
                                placeholder={t('login.placeholder')}
                                placeholderTextColor={colors.textMuted}
                                keyboardType="phone-pad"
                                maxLength={10}
                                value={phone}
                                onChangeText={(val) => {
                                    setInlineError(null);
                                    setPhone(val);
                                }}
                                returnKeyType="done"
                                onSubmitEditing={handleSendOTP}
                                accessibilityLabel="Mobile number"
                            />
                        </View>

                        {inlineError ? (
                            <View style={styles.errorRow}>
                                <Feather name="alert-circle" size={14} color={colors.error} />
                                <Text style={styles.errorText}>{inlineError}</Text>
                            </View>
                        ) : null}

                        <TouchableOpacity
                            style={[styles.btn, loading && styles.btnDisabled]}
                            onPress={handleSendOTP}
                            disabled={loading}
                            activeOpacity={0.85}
                            accessibilityRole="button"
                            accessibilityLabel={t('common.getOTP')}
                        >
                            {loading ? (
                                <ActivityIndicator color={colors.white} />
                            ) : (
                                <Text style={styles.btnText}>{t('common.getOTP')}</Text>
                            )}
                        </TouchableOpacity>

                        <Text style={styles.demoNote}>{t('login.demoNote')}</Text>
                    </View>

                    {/* Footer — Terms link opens embedded screen */}
                    <Text style={styles.footerText}>
                        {t('login.termsNote')}{' '}
                        <Text
                            style={styles.link}
                            accessibilityRole="link"
                            onPress={() => router.push('../terms')}
                        >
                            {t('login.termsLink')}
                        </Text>
                    </Text>
                </View>
            </ScrollView>
        </KeyboardAvoidingView>
    );
}

const styles = StyleSheet.create({
    flex: { flex: 1, backgroundColor: colors.navy },
    container: { flexGrow: 1, paddingHorizontal: 24, justifyContent: 'center' },
    inner: { width: '100%', maxWidth: 440, alignSelf: 'center', position: 'relative' },
    header: { alignItems: 'center', marginBottom: 32, marginTop: 28 },
    logoContainer: {
        width: 80, height: 80, borderRadius: 24,
        backgroundColor: colors.primary,
        alignItems: 'center', justifyContent: 'center',
        marginBottom: 16,
        shadowColor: colors.primary,
        shadowOffset: { width: 0, height: 8 },
        shadowOpacity: 0.4, shadowRadius: 16,
        elevation: 10,
    },
    appName: { fontFamily: Fonts.black, fontSize: 28, color: colors.white, letterSpacing: -0.5 },
    tagline: { fontFamily: Fonts.regular, fontSize: 14, color: colors.textMuted, marginTop: 4 },
    card: {
        backgroundColor: colors.surface,
        borderRadius: 24, padding: 28,
        shadowColor: '#000', shadowOffset: { width: 0, height: 20 },
        shadowOpacity: 0.15, shadowRadius: 40, elevation: 10,
    },
    partnerPill: {
        flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: 6,
        backgroundColor: colors.primaryLight, paddingHorizontal: 10, paddingVertical: 5,
        borderRadius: 999, marginBottom: 12,
    },
    partnerDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: colors.primary },
    partnerPillText: { fontFamily: Fonts.bold, fontSize: 10, color: colors.primary, letterSpacing: 0.6 },
    title: { fontFamily: Fonts.bold, fontSize: 22, color: colors.text, marginBottom: 6 },
    subtitle: { fontFamily: Fonts.regular, fontSize: 14, color: colors.textSecondary, marginBottom: 24 },
    inputContainer: {
        flexDirection: 'row', alignItems: 'center', minHeight: 54,
        borderWidth: 1.5, borderColor: colors.border,
        borderRadius: 14, overflow: 'hidden', marginBottom: 14,
    },
    inputErrorBorder: { borderColor: colors.error },
    prefixBox: {
        backgroundColor: colors.background, paddingHorizontal: 14,
        paddingVertical: 16, borderRightWidth: 1.5, borderRightColor: colors.border,
    },
    prefix: { fontFamily: Fonts.medium, fontSize: 15, color: colors.text },
    input: {
        flex: 1, paddingHorizontal: 14, paddingVertical: 16,
        fontFamily: Fonts.medium, fontSize: 16, color: colors.text,
    },
    errorRow: {
        flexDirection: 'row', alignItems: 'center', gap: 6,
        backgroundColor: colors.errorLight, paddingHorizontal: 12, paddingVertical: 8,
        borderRadius: 10, marginBottom: 14,
    },
    errorText: { flex: 1, fontFamily: Fonts.medium, fontSize: 12, color: colors.error },
    btn: {
        backgroundColor: colors.primary, borderRadius: 14, minHeight: 52,
        paddingVertical: 16, alignItems: 'center', justifyContent: 'center',
        shadowColor: colors.primary, shadowOffset: { width: 0, height: 4 },
        shadowOpacity: 0.3, shadowRadius: 8, elevation: 4,
    },
    btnDisabled: { opacity: 0.6 },
    btnText: { fontFamily: Fonts.bold, fontSize: 16, color: colors.white },
    demoNote: {
        textAlign: 'center', marginTop: 12,
        fontFamily: Fonts.regular, fontSize: 12, color: colors.textMuted,
    },
    footerText: {
        textAlign: 'center', marginTop: 24,
        fontFamily: Fonts.regular, fontSize: 13, color: colors.textMuted,
    },
    link: { color: colors.primary, fontFamily: Fonts.medium },
    langToggle: {
        position: 'absolute', right: 0, minHeight: 44,
        backgroundColor: 'rgba(255,255,255,0.15)',
        flexDirection: 'row', alignItems: 'center', gap: 6,
        paddingHorizontal: 14, paddingVertical: 10,
        borderRadius: 22, zIndex: 10,
    },
    langText: { fontFamily: Fonts.bold, fontSize: 13, color: colors.white },
});