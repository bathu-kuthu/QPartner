import React, { useState, useEffect } from 'react';
import {
    View, Text, TouchableOpacity, StyleSheet, ScrollView, ActivityIndicator,
} from 'react-native';
import { router } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Feather } from '@expo/vector-icons';
import { colors, Fonts } from '@/constants/colors';
import { useAuth } from '@/contexts/auth-context';
import { useTranslation } from 'react-i18next';

type VehicleCategory = 'taxi' | 'bike' | 'logistics';
type VehicleType = string;

export default function OnboardingScreen() {
    const insets = useSafeAreaInsets();
    const { driver, refreshDriver } = useAuth();
    const { t } = useTranslation();
    const [category, setCategory] = useState<VehicleCategory | null>(null);
    const [vehicleType, setVehicleType] = useState<VehicleType | null>(null);
    const [checkingStatus, setCheckingStatus] = useState(false);

    // Auto-navigate to dashboard when driver status is verified
    useEffect(() => {
        if (driver?.rider_status === 'verified') {
            router.replace('/(tabs)/bookings');
        }
    }, [driver?.rider_status]);

    // Safety net: periodically check backend status while pending in case Realtime disconnects
    useEffect(() => {
        if (driver?.rider_status !== 'pending') return;

        const interval = setInterval(() => {
            refreshDriver();
        }, 3000);

        return () => clearInterval(interval);
    }, [driver?.rider_status, refreshDriver]);

    const handleCheckStatus = async () => {
        setCheckingStatus(true);
        try {
            await refreshDriver();
        } finally {
            setCheckingStatus(false);
        }
    };

    const TAXI_VEHICLES = [
        { id: 'auto', label: t('onboarding.vehicles.auto'), icon: '🛺', desc: t('onboarding.vehicles.autoDesc') },
        { id: 'cab', label: t('onboarding.vehicles.cab'), icon: '🚗', desc: t('onboarding.vehicles.cabDesc') },
    ];

    const LOGISTICS_VEHICLES = [
        { id: 'bike', label: t('onboarding.vehicles.bike'), icon: '🏍️', desc: t('onboarding.vehicles.logBikeDesc') },
        { id: 'cab', label: t('onboarding.vehicles.cab'), icon: '🚗', desc: t('onboarding.vehicles.cabDesc') },
        { id: 'mini_truck', label: t('onboarding.vehicles.miniVan'), icon: '🛻', desc: t('onboarding.vehicles.miniVanDesc') },
        { id: 'truck', label: t('onboarding.vehicles.truck'), icon: '🚚', desc: t('onboarding.vehicles.truckDesc') },
    ];

    const BIKE_SERVICES = [
        { id: 'food', label: 'Food', icon: '🍔', desc: 'Restaurant meals & deliveries' },
        { id: 'grocery', label: 'Grocery', icon: '🛒', desc: 'Supermarket & grocery items' },
        { id: 'logistics', label: 'Logistics', icon: '📦', desc: 'Parcels & courier deliveries' },
    ];

    const vehicles = category === 'taxi' ? TAXI_VEHICLES : category === 'logistics' ? LOGISTICS_VEHICLES : [];

    const handleContinue = () => {
        if (!category || !vehicleType) return;
        const targetCategory = category === 'bike' ? 'taxi' : category;
        router.push(`/documents?category=${targetCategory}&vehicleType=${vehicleType}&serviceCategory=${category}`);
    };

    const normalizedStatus = (driver?.rider_status ?? '').trim().toLowerCase();

    // If driver is already verified, prevent fallthrough to vehicle setup while root router transitions
    if (normalizedStatus === 'verified') {
        return (
            <View style={[styles.container, { paddingTop: insets.top, justifyContent: 'center', alignItems: 'center' }]}>
                <ActivityIndicator size="large" color={colors.primary} />
            </View>
        );
    }

    // If driver already submitted docs, show pending screen
    if (normalizedStatus === 'pending') {
        return (
            <View style={[styles.container, { paddingTop: insets.top }]}>
                <View style={styles.pendingContent}>
                    <View style={styles.pendingIcon}>
                        <Feather name="clock" size={40} color={colors.warning} />
                    </View>
                    <View style={[styles.statusBadgePill, { backgroundColor: colors.warningLight }]}>
                        <Text style={[styles.statusBadgeText, { color: '#B45309' }]}>UNDER REVIEW</Text>
                    </View>
                    <Text style={styles.pendingTitle}>{t('onboarding.underReview')}</Text>
                    <Text style={styles.pendingSubtitle}>
                        {t('onboarding.reviewSubtitle')}
                    </Text>
                    <View style={styles.pendingSteps}>
                        {[t('onboarding.step1'), t('onboarding.step2'), t('onboarding.step3')].map((step, i) => (
                            <View key={i} style={styles.stepRow}>
                                <View style={[styles.stepDot, i === 0 && styles.stepDotDone, i === 1 && styles.stepDotActive]} />
                                <Text style={[styles.stepText, i <= 1 && styles.stepTextActive]}>{step}</Text>
                            </View>
                        ))}
                    </View>
                    <TouchableOpacity
                        style={styles.checkStatusBtn}
                        onPress={handleCheckStatus}
                        disabled={checkingStatus}
                        activeOpacity={0.8}
                        accessibilityRole="button"
                        accessibilityLabel="Refresh verification status"
                    >
                        {checkingStatus ? (
                            <ActivityIndicator size="small" color={colors.primary} />
                        ) : (
                            <>
                                <Feather name="refresh-cw" size={16} color={colors.primary} />
                                <Text style={styles.checkStatusText}>{t('common.refresh') || 'Check Status'}</Text>
                            </>
                        )}
                    </TouchableOpacity>
                </View>
            </View>
        );
    }

    if (normalizedStatus === 'rejected') {
        return (
            <View style={[styles.container, { paddingTop: insets.top }]}>
                <View style={styles.pendingContent}>
                    <View style={[styles.pendingIcon, { backgroundColor: colors.errorLight }]}>
                        <Feather name="x-circle" size={40} color={colors.error} />
                    </View>
                    <View style={[styles.statusBadgePill, { backgroundColor: colors.errorLight }]}>
                        <Text style={[styles.statusBadgeText, { color: colors.error }]}>ACTION REQUIRED</Text>
                    </View>
                    <Text style={styles.pendingTitle}>{t('onboarding.rejected')}</Text>
                    <Text style={styles.pendingSubtitle}>
                        {t('onboarding.rejectedSubtitle')}
                    </Text>
                    <TouchableOpacity
                        style={styles.resubmitBtn}
                        onPress={() => router.push('/documents')}
                        accessibilityRole="button"
                        accessibilityLabel={t('onboarding.resubmit')}
                    >
                        <Text style={styles.resubmitText}>{t('onboarding.resubmit')}</Text>
                    </TouchableOpacity>
                </View>
            </View>
        );
    }

    return (
        <View style={[styles.container, { paddingTop: insets.top }]}>
            <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
                {/* Header */}
                <View style={styles.header}>
                    <Text style={styles.greeting}>{t('onboarding.hi', { name: driver?.name?.split(' ')[0] })}</Text>
                    <Text style={styles.title}>{t('onboarding.title')}</Text>
                    <Text style={styles.subtitle}>{t('onboarding.subtitle')}</Text>
                </View>

                {/* Category Selection */}
                <Text style={styles.sectionLabel}>{t('onboarding.categoryLabel')}</Text>
                <View style={styles.categoryRow}>
                    <TouchableOpacity
                        style={[styles.categoryCard, category === 'bike' && styles.categorySelected]}
                        onPress={() => { setCategory('bike'); setVehicleType('bike'); }}
                        activeOpacity={0.8}
                    >
                        <Text style={styles.categoryIcon}>🏍️</Text>
                        <Text style={[styles.categoryLabel, category === 'bike' && styles.categoryLabelSelected]}>{t('onboarding.vehicles.bike')}</Text>
                        <Text style={styles.categoryDesc}>{t('onboarding.vehicles.bikeDesc')}</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                        style={[styles.categoryCard, category === 'taxi' && styles.categorySelected]}
                        onPress={() => { setCategory('taxi'); setVehicleType(null); }}
                        activeOpacity={0.8}
                    >
                        <Text style={styles.categoryIcon}>🚖</Text>
                        <Text style={[styles.categoryLabel, category === 'taxi' && styles.categoryLabelSelected]}>{t('onboarding.taxi')}</Text>
                        <Text style={styles.categoryDesc}>{t('onboarding.taxiDesc')}</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                        style={[styles.categoryCard, category === 'logistics' && styles.categorySelected]}
                        onPress={() => { setCategory('logistics'); setVehicleType(null); }}
                        activeOpacity={0.8}
                    >
                        <Text style={styles.categoryIcon}>🚚</Text>
                        <Text style={[styles.categoryLabel, category === 'logistics' && styles.categoryLabelSelected]}>{t('onboarding.logistics')}</Text>
                        <Text style={styles.categoryDesc}>{t('onboarding.logisticsDesc')}</Text>
                    </TouchableOpacity>
                </View>

                {/* Vehicle Type (Taxi & Logistics only) */}
                {category && category !== 'bike' && vehicles.length > 0 && (
                    <>
                        <Text style={styles.sectionLabel}>{t('onboarding.vehicleType')}</Text>
                        {vehicles.map((v) => (
                            <TouchableOpacity
                                key={v.id}
                                style={[styles.vehicleCard, vehicleType === v.id && styles.vehicleSelected]}
                                onPress={() => setVehicleType(v.id)}
                                activeOpacity={0.8}
                            >
                                <Text style={styles.vehicleIcon}>{v.icon}</Text>
                                <View style={styles.vehicleInfo}>
                                    <Text style={[styles.vehicleLabel, vehicleType === v.id && styles.vehicleLabelSelected]}>
                                        {v.label}
                                    </Text>
                                    <Text style={styles.vehicleDesc}>{v.desc}</Text>
                                </View>
                                <View style={[styles.radio, vehicleType === v.id && styles.radioSelected]}>
                                    {vehicleType === v.id && <View style={styles.radioDot} />}
                                </View>
                            </TouchableOpacity>
                        ))}
                    </>
                )}

                {/* Bike Services (Static / Mandatory) */}
                {category === 'bike' && (
                    <>
                        <Text style={styles.sectionLabel}>Services</Text>
                        {BIKE_SERVICES.map((s) => (
                            <View key={s.id} style={styles.serviceCard}>
                                <View style={styles.serviceCheck}>
                                    <Feather name="check" size={13} color={colors.white} />
                                </View>
                                <Text style={styles.serviceIcon}>{s.icon}</Text>
                                <View style={styles.serviceInfo}>
                                    <Text style={styles.serviceLabel}>{s.label}</Text>
                                    <Text style={styles.serviceDesc}>{s.desc}</Text>
                                </View>
                                <View style={styles.includedBadge}>
                                    <Text style={styles.includedBadgeText}>Included</Text>
                                </View>
                            </View>
                        ))}
                    </>
                )}

                {/* Continue */}
                <TouchableOpacity
                    style={[styles.continueBtn, (!category || !vehicleType) && styles.continueBtnDisabled]}
                    onPress={handleContinue}
                    disabled={!category || !vehicleType}
                    activeOpacity={0.85}
                >
                    <Text style={styles.continueBtnText}>{t('onboarding.continue')}</Text>
                    <Feather name="arrow-right" size={18} color={colors.white} />
                </TouchableOpacity>

                <View style={{ height: 32 }} />
            </ScrollView>
        </View>
    );
}

const styles = StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    scroll: { paddingHorizontal: 20, paddingBottom: 20 },
    header: { paddingTop: 24, paddingBottom: 28 },
    greeting: { fontFamily: Fonts.medium, fontSize: 15, color: colors.textSecondary, marginBottom: 4 },
    title: { fontFamily: Fonts.black, fontSize: 26, color: colors.text, marginBottom: 6 },
    subtitle: { fontFamily: Fonts.regular, fontSize: 14, color: colors.textSecondary },
    sectionLabel: { fontFamily: Fonts.bold, fontSize: 13, color: colors.textSecondary, textTransform: 'uppercase', letterSpacing: 0.8, marginBottom: 12 },
    categoryRow: { flexDirection: 'row', gap: 10, marginBottom: 28 },
    categoryCard: {
        flex: 1, backgroundColor: colors.surface, borderRadius: 16,
        paddingVertical: 14, paddingHorizontal: 6, alignItems: 'center', borderWidth: 2, borderColor: colors.border,
    },
    categorySelected: { borderColor: colors.primary, backgroundColor: colors.primaryLight },
    categoryIcon: { fontSize: 28, marginBottom: 6 },
    categoryLabel: { fontFamily: Fonts.bold, fontSize: 14, color: colors.text, marginBottom: 2, textAlign: 'center' },
    categoryLabelSelected: { color: colors.primary },
    categoryDesc: { fontFamily: Fonts.regular, fontSize: 11, color: colors.textMuted, textAlign: 'center' },
    vehicleCard: {
        flexDirection: 'row', alignItems: 'center', gap: 14,
        backgroundColor: colors.surface, borderRadius: 14,
        padding: 16, marginBottom: 10, borderWidth: 1.5, borderColor: colors.border,
    },
    vehicleSelected: { borderColor: colors.primary, backgroundColor: colors.primaryLight },
    vehicleIcon: { fontSize: 28 },
    vehicleInfo: { flex: 1 },
    vehicleLabel: { fontFamily: Fonts.bold, fontSize: 15, color: colors.text, marginBottom: 2 },
    vehicleLabelSelected: { color: colors.primary },
    vehicleDesc: { fontFamily: Fonts.regular, fontSize: 13, color: colors.textMuted },
    radio: {
        width: 22, height: 22, borderRadius: 11, borderWidth: 2,
        borderColor: colors.border, alignItems: 'center', justifyContent: 'center',
    },
    radioSelected: { borderColor: colors.primary },
    radioDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.primary },
    serviceCard: {
        flexDirection: 'row', alignItems: 'center', gap: 12,
        backgroundColor: colors.surface, borderRadius: 14,
        padding: 14, marginBottom: 10, borderWidth: 1.5, borderColor: colors.border,
    },
    serviceCheck: {
        width: 22, height: 22, borderRadius: 6,
        backgroundColor: colors.success, alignItems: 'center', justifyContent: 'center',
    },
    serviceIcon: { fontSize: 24 },
    serviceInfo: { flex: 1 },
    serviceLabel: { fontFamily: Fonts.bold, fontSize: 15, color: colors.text, marginBottom: 2 },
    serviceDesc: { fontFamily: Fonts.regular, fontSize: 12, color: colors.textMuted },
    includedBadge: {
        backgroundColor: colors.successLight, paddingVertical: 4, paddingHorizontal: 8,
        borderRadius: 8,
    },
    includedBadgeText: { fontFamily: Fonts.bold, fontSize: 11, color: colors.success },
    continueBtn: {
        backgroundColor: colors.primary, borderRadius: 14, marginTop: 24, minHeight: 52,
        paddingVertical: 16, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
        shadowColor: colors.primary, shadowOffset: { width: 0, height: 4 },
        shadowOpacity: 0.3, shadowRadius: 8, elevation: 4,
    },
    continueBtnDisabled: { opacity: 0.4 },
    continueBtnText: { fontFamily: Fonts.bold, fontSize: 16, color: colors.white },
    // Pending/rejected states
    pendingContent: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32, maxWidth: 480, alignSelf: 'center', width: '100%' },
    pendingIcon: {
        width: 90, height: 90, borderRadius: 45, backgroundColor: colors.warningLight,
        alignItems: 'center', justifyContent: 'center', marginBottom: 16,
    },
    statusBadgePill: {
        paddingHorizontal: 12, paddingVertical: 4, borderRadius: 999, marginBottom: 12,
    },
    statusBadgeText: { fontFamily: Fonts.bold, fontSize: 11, letterSpacing: 0.8 },
    pendingTitle: { fontFamily: Fonts.black, fontSize: 24, color: colors.text, marginBottom: 12, textAlign: 'center' },
    pendingSubtitle: { fontFamily: Fonts.regular, fontSize: 15, color: colors.textSecondary, textAlign: 'center', lineHeight: 22, marginBottom: 32 },
    pendingSteps: { width: '100%', gap: 16 },
    stepRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
    stepDot: { width: 12, height: 12, borderRadius: 6, backgroundColor: colors.border },
    stepDotDone: { backgroundColor: colors.success },
    stepDotActive: { backgroundColor: colors.warning, width: 16, height: 16, borderRadius: 8 },
    stepText: { fontFamily: Fonts.medium, fontSize: 14, color: colors.textMuted },
    stepTextActive: { color: colors.text },
    resubmitBtn: {
        backgroundColor: colors.primary, borderRadius: 14, paddingVertical: 14, paddingHorizontal: 32, minHeight: 48, justifyContent: 'center',
    },
    resubmitText: { fontFamily: Fonts.bold, fontSize: 15, color: colors.white },
    checkStatusBtn: {
        flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, minHeight: 44,
        marginTop: 28, paddingVertical: 12, paddingHorizontal: 24,
        borderRadius: 12, backgroundColor: colors.primaryLight,
    },
    checkStatusText: { fontFamily: Fonts.bold, fontSize: 14, color: colors.primary },
});
