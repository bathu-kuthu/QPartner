import React, { useState, useEffect, useCallback } from 'react';
import {
    View, Text, StyleSheet, ScrollView, TouchableOpacity,
    Alert, RefreshControl, ActivityIndicator, Linking, Modal, Platform, Image
} from 'react-native';
import { router } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Feather } from '@expo/vector-icons';
import { format, startOfDay } from 'date-fns';
import { colors, Fonts } from '@/constants/colors';
import { useAuth } from '@/contexts/auth-context';
import { DriverService } from '@/services/driver.service';
import { CommissionSettlement } from '@/types';
import { useTranslation } from 'react-i18next';

export default function ProfileScreen() {
    const insets = useSafeAreaInsets();
    const { driver, logout, refreshDriver } = useAuth();
    const { t } = useTranslation();
    const [totalEarnings, setTotalEarnings] = useState(0);
    const [todayEarnings, setTodayEarnings] = useState(0);
    const [todayRides, setTodayRides] = useState(0);
    const [pendingCommission, setPendingCommission] = useState(0);
    const [totalCommissionPaid, setTotalCommissionPaid] = useState(0);
    const [settlements, setSettlements] = useState<CommissionSettlement[]>([]);
    const [loading, setLoading] = useState(true);
    const [refreshing, setRefreshing] = useState(false);
    const [helpModal, setHelpModal] = useState(false);
    const [reasonModal, setReasonModal] = useState(false);

    const REASONS = [
        t('support.reason_payout'),
        t('support.reason_ride'),
        t('support.reason_account'),
        t('support.reason_app'),
        t('support.reason_other')
    ];

    const handleCallSupport = async (phone: string = '9715749855') => {
        const url = `tel:${phone}`;
        try {
            const canOpen = await Linking.canOpenURL(url);
            if (canOpen) {
                await Linking.openURL(url);
            } else {
                Alert.alert(t('support.title') || 'Support', `Call support at: ${phone}`);
            }
        } catch {
            Alert.alert(t('support.title') || 'Support', `Call support at: ${phone}`);
        }
    };

    const handleHelpAction = async (reason: string) => {
        setReasonModal(false);
        setHelpModal(false);

        const driverName = driver?.name || 'N/A';
        const driverPhone = driver?.phone || 'N/A';
        const driverId = driver?.id || 'N/A';

        const bodyText = `Driver: ${driverName}\nPhone: ${driverPhone}\nID: ${driverId}\nReason: ${reason}\n\n`;
        const phoneNo = '9715749855';
        const url = Platform.OS === 'ios' ? `sms:${phoneNo}&body=${encodeURIComponent(bodyText)}` : `sms:${phoneNo}?body=${encodeURIComponent(bodyText)}`;
        
        try {
            const canOpen = await Linking.canOpenURL(url);
            if (canOpen) {
                await Linking.openURL(url);
            } else {
                Alert.alert(t('support.title') || 'Support', `Please SMS Support at ${phoneNo} regarding: ${reason}`);
            }
        } catch {
            Alert.alert(t('support.title') || 'Support', `Please SMS Support at ${phoneNo} regarding: ${reason}`);
        }
    };

    const loadEarnings = useCallback(async () => {
        if (!driver?.id) return;
        try {
            const [all, today, commSummary, commHistory, rideHistory] = await Promise.all([
                DriverService.getEarnings(driver.id),
                DriverService.getTodayEarnings(driver.id),
                DriverService.getCommissionSummary(driver.id),
                DriverService.getCommissionSettlements(driver.id),
                DriverService.getRideHistory(driver.id),
            ]);
            const totalNet = all.reduce((sum, e) => sum + (Number(e.amount) || 0), 0);
            setTotalEarnings(totalNet);
            setTodayEarnings(today);
            setPendingCommission(commSummary.pendingCommission);
            setTotalCommissionPaid(commSummary.totalCommissionPaid);
            setSettlements(commHistory);

            const todayStart = startOfDay(new Date());
            const countToday = rideHistory.filter(
                r => r.status === 'completed' && new Date(r.created_at) >= todayStart
            ).length;
            setTodayRides(countToday);
        } finally {
            setLoading(false);
            setRefreshing(false);
        }
    }, [driver?.id, driver?.pending_commission]);

    useEffect(() => { loadEarnings(); }, [loadEarnings]);

    const handleRefresh = () => {
        setRefreshing(true);
        refreshDriver().then(loadEarnings);
    };

    const handleLogout = () => {
        if (Platform.OS === 'web') {
            const confirmed = typeof window !== 'undefined' && typeof window.confirm === 'function'
                ? window.confirm(t('profile.logoutConfirm'))
                : true;
            if (confirmed) {
                logout().then(() => router.replace('/(auth)/login'));
            }
            return;
        }
        Alert.alert(t('profile.logout'), t('profile.logoutConfirm'), [
            { text: t('common.cancel'), style: 'cancel' },
            {
                text: t('profile.logout'),
                style: 'destructive',
                onPress: async () => {
                    await logout();
                    router.replace('/(auth)/login');
                }
            },
        ]);
    };

    const menuItems = [
        {
            icon: 'trending-up' as const,
            label: t('profile.earnings'),
            subtitle: t('profile.earningsTotal', { amount: totalEarnings.toFixed(0) }),
            color: colors.success,
            onPress: () => Alert.alert(
                t('profile.earnings'),
                `${t('history.total', { amount: totalEarnings.toFixed(2) })}\n${t('profile.todayEarnings')}: ₹${todayEarnings.toFixed(2)}`
            ),
        },
        {
            icon: 'file-text' as const,
            label: t('profile.myDocs'),
            subtitle: `Status: ${driver?.rider_status === 'verified' ? t('profile.statusVerified') : driver?.rider_status ?? '—'}`,
            color: colors.primary,
            onPress: () => router.push('/documents'),
        },
        {
            icon: 'help-circle' as const,
            label: t('profile.help'),
            subtitle: t('profile.helpSubtitle'),
            color: colors.warning,
            onPress: () => setHelpModal(true),
        },
        {
            icon: 'shield' as const,
            label: t('profile.terms'),
            subtitle: t('profile.termsSubtitle'),
            color: colors.info,
            // ✅ Opens the embedded Terms screen — no internet required
            onPress: () => router.push('../terms'),
        },
    ];

    if (loading) {
        return (
            <View style={[styles.container, { paddingTop: insets.top }]} accessibilityRole="progressbar" accessibilityLabel="Loading driver profile">
                <View style={styles.header}>
                    <Text style={styles.headerTitle}>{t('profile.title')}</Text>
                </View>
                <View style={styles.profileCard}>
                    <View style={[styles.avatarBox, { backgroundColor: '#E2E8F0' }]} />
                    <View style={styles.profileInfo}>
                        <View style={{ width: 130, height: 16, borderRadius: 6, backgroundColor: '#E2E8F0', marginBottom: 6 }} />
                        <View style={{ width: 96, height: 13, borderRadius: 5, backgroundColor: '#F1F5F9', marginBottom: 6 }} />
                        <View style={{ width: 110, height: 12, borderRadius: 5, backgroundColor: '#E2E8F0' }} />
                    </View>
                </View>
                <View style={styles.statsGrid}>
                    {[1, 2, 3].map((statIdx) => (
                        <View key={statIdx} style={styles.statBox}>
                            <View style={{ width: 48, height: 22, borderRadius: 6, backgroundColor: '#E2E8F0', marginBottom: 4 }} />
                            <View style={{ width: 64, height: 12, borderRadius: 4, backgroundColor: '#F1F5F9' }} />
                        </View>
                    ))}
                </View>
                <View style={[styles.earningsCard, { backgroundColor: '#F1F5F9' }]}>
                    <View style={{ width: '100%', height: 24, borderRadius: 6, backgroundColor: '#E2E8F0' }} />
                </View>
            </View>
        );
    }

    return (
        <View style={[styles.container, { paddingTop: insets.top }]}>
            <View style={styles.header}>
                <Text style={styles.headerTitle}>{t('profile.title')}</Text>
            </View>

            <ScrollView
                contentContainerStyle={styles.scroll}
                showsVerticalScrollIndicator={false}
                refreshControl={
                    <RefreshControl refreshing={refreshing} onRefresh={handleRefresh} tintColor={colors.primary} />
                }
            >
                {/* Avatar & info */}
                <View style={styles.profileCard}>
                    <View style={styles.avatarBox}>
                        {driver?.avatar ? (
                            <Image source={{ uri: driver.avatar }} style={styles.avatarImage} />
                        ) : (
                            <Text style={styles.avatarText}>
                                {driver?.name?.charAt(0)?.toUpperCase() ?? '?'}
                            </Text>
                        )}
                    </View>
                    <View style={styles.profileInfo}>
                        <Text style={styles.driverName}>{driver?.name}</Text>
                        <Text style={styles.driverPhone}>{driver?.phone}</Text>
                        <View style={styles.verifiedBadge}>
                            <Feather name="check-circle" size={12} color={colors.success} />
                            <Text style={styles.verifiedText}>
                                {driver?.vehicle_category === 'logistics'
                                    ? `📦 ${t('onboarding.logistics')}`
                                    : `🚖 ${t('onboarding.taxi')}`} ·{' '}
                                {driver?.vehicle_type?.toUpperCase()}
                            </Text>
                        </View>
                    </View>
                    <View style={styles.ratingBadge}>
                        <Text style={styles.ratingValue}>⭐ {driver?.rating?.toFixed(1)}</Text>
                    </View>
                </View>

                {/* Stats */}
                <View style={styles.statsGrid}>
                    <View style={styles.statBox}>
                        <Text style={styles.statValue}>₹{todayEarnings.toFixed(0)}</Text>
                        <Text style={styles.statLabel}>{t('profile.todayEarnings')}</Text>
                    </View>
                    <View style={styles.statDivider} />
                    <View style={styles.statBox}>
                        <Text style={styles.statValue}>{todayRides}</Text>
                        <Text style={styles.statLabel}>{t('profile.todayRides')}</Text>
                    </View>
                    <View style={styles.statDivider} />
                    <View style={styles.statBox}>
                        <Text style={styles.statValue}>{driver?.total_rides ?? 0}</Text>
                        <Text style={styles.statLabel}>{t('profile.totalRides')}</Text>
                    </View>
                </View>

                {/* Earnings breakdown */}
                <View style={styles.earningsCard}>
                    <View style={styles.earningsRow}>
                        <Feather name="dollar-sign" size={18} color={colors.success} />
                        <Text style={styles.earningsTitle}>{t('profile.totalEarnings')}</Text>
                        <Text style={styles.earningsAmount}>₹{totalEarnings.toFixed(2)}</Text>
                    </View>
                </View>

                {/* Platform Commission Card (Rs 5 per completed ride; resets to 0 on GPay/Cash settlement) */}
                <View style={styles.commissionCard}>
                    <View style={styles.commissionHeader}>
                        <View style={styles.commissionTitleWrap}>
                            <Feather name="credit-card" size={18} color={pendingCommission > 0 ? colors.orange : colors.success} />
                            <Text style={styles.commissionTitle}>Platform Commission (₹5 / ride)</Text>
                        </View>
                        <View
                            style={[
                                styles.commissionBadge,
                                { backgroundColor: pendingCommission > 0 ? '#FEF3C7' : '#DCFCE7' },
                            ]}
                        >
                            <Text
                                style={[
                                    styles.commissionBadgeText,
                                    { color: pendingCommission > 0 ? '#B45309' : '#15803D' },
                                ]}
                            >
                                {pendingCommission > 0 ? 'DUE' : 'SETTLED'}
                            </Text>
                        </View>
                    </View>

                    <Text style={styles.commissionBalance}>₹{pendingCommission.toFixed(2)}</Text>
                    <Text style={styles.commissionSub}>
                        {pendingCommission > 0
                            ? 'Pay via GPay or Cash to Quickora Admin. Balance resets to ₹0 once verified.'
                            : 'All ride commissions settled! Balance is ₹0.'}
                    </Text>

                    <View style={styles.commissionFooterRow}>
                        <Text style={styles.commissionMeta}>Total Settled: ₹{totalCommissionPaid.toFixed(0)}</Text>
                        {settlements[0] && (
                            <Text style={styles.commissionMeta}>
                                Last: {settlements[0].payment_method.toUpperCase()} ₹{Number(settlements[0].amount_settled).toFixed(0)} •{' '}
                                {format(new Date(settlements[0].settled_at), 'dd MMM')}
                            </Text>
                        )}
                    </View>
                </View>

                {/* Menu items */}
                <View style={styles.menuCard}>
                    {menuItems.map((item, idx) => (
                        <React.Fragment key={item.label}>
                            <TouchableOpacity
                                style={styles.menuItem}
                                onPress={item.onPress}
                                activeOpacity={0.7}
                                accessibilityRole="button"
                                accessibilityLabel={item.label}
                            >
                                <View style={[styles.menuIconBox, { backgroundColor: item.color + '20' }]}>
                                    <Feather name={item.icon} size={18} color={item.color} />
                                </View>
                                <View style={styles.menuText}>
                                    <Text style={styles.menuLabel}>{item.label}</Text>
                                    <Text style={styles.menuSubtitle}>{item.subtitle}</Text>
                                </View>
                                <Feather name="chevron-right" size={18} color={colors.textMuted} />
                            </TouchableOpacity>
                            {idx < menuItems.length - 1 && <View style={styles.menuDivider} />}
                        </React.Fragment>
                    ))}
                </View>

                {/* Vehicle info */}
                <View style={styles.vehicleCard}>
                    <Text style={styles.vehicleCardTitle}>{t('profile.vehicleDetails')}</Text>
                    <View style={styles.vehicleRow}>
                        <Text style={styles.vehicleKey}>{t('profile.type')}</Text>
                        <Text style={styles.vehicleVal}>{driver?.vehicle_type?.toUpperCase() ?? '—'}</Text>
                    </View>
                    <View style={styles.vehicleRow}>
                        <Text style={styles.vehicleKey}>{t('profile.number')}</Text>
                        <Text style={styles.vehicleVal}>{driver?.vehicle_number ?? '—'}</Text>
                    </View>
                    <View style={styles.vehicleRow}>
                        <Text style={styles.vehicleKey}>{t('profile.category')}</Text>
                        <Text style={styles.vehicleVal}>
                            {driver?.vehicle_category === 'logistics'
                                ? `📦 ${t('onboarding.logistics')}`
                                : `🚖 ${t('onboarding.taxi')}`}
                        </Text>
                    </View>
                    <View style={[styles.vehicleRow, { borderBottomWidth: 0 }]}>
                        <Text style={styles.vehicleKey}>{t('profile.memberSince')}</Text>
                        <Text style={styles.vehicleVal}>
                            {driver?.created_at ? format(new Date(driver.created_at), 'MMM yyyy') : '—'}
                        </Text>
                    </View>
                </View>

                <TouchableOpacity
                    style={styles.logoutBtn}
                    onPress={handleLogout}
                    activeOpacity={0.85}
                    accessibilityRole="button"
                    accessibilityLabel={t('profile.logout')}
                >
                    <Feather name="log-out" size={18} color={colors.error} />
                    <Text style={styles.logoutText}>{t('profile.logout')}</Text>
                </TouchableOpacity>

                <Text style={styles.version}>{t('profile.version')}</Text>
                <View style={{ height: 32 }} />
            </ScrollView>

            {/* ─── Help & Support Modal ─── */}
            <Modal visible={helpModal} animationType="slide" transparent>
                <View style={styles.modalOverlay}>
                    <View style={styles.modalContent}>
                        <Text style={styles.modalTitle}>{t('support.title') || 'Help & Support'}</Text>
                        <TouchableOpacity style={styles.supportOption} onPress={() => handleCallSupport('9715749855')}>
                            <View style={[styles.supportIconBox, { backgroundColor: colors.success + '15' }]}>
                                <Feather name="phone-call" size={20} color={colors.success} />
                            </View>
                            <Text style={styles.supportOptionText}>{t('support.call_support') || 'Call Support'}</Text>
                            <Feather name="chevron-right" size={16} color={colors.textMuted} />
                        </TouchableOpacity>
                        <TouchableOpacity style={styles.supportOption} onPress={() => setReasonModal(true)}>
                            <View style={[styles.supportIconBox, { backgroundColor: colors.primary + '15' }]}>
                                <Feather name="message-circle" size={20} color={colors.primary} />
                            </View>
                            <Text style={styles.supportOptionText}>{t('support.send_msg') || 'Send Message'}</Text>
                            <Feather name="chevron-right" size={16} color={colors.textMuted} />
                        </TouchableOpacity>
                        <TouchableOpacity style={styles.closeBtn} onPress={() => setHelpModal(false)}>
                            <Text style={styles.closeBtnText}>{t('common.close') || 'Close'}</Text>
                        </TouchableOpacity>
                    </View>
                </View>
            </Modal>

            {/* ─── Reason Modal ─── */}
            <Modal visible={reasonModal} animationType="slide">
                <View style={[styles.reasonContent, { paddingTop: insets.top + 20 }]}>
                    <View style={styles.reasonHeader}>
                        <Text style={styles.reasonTitle}>{t('support.select_reason') || 'Select a Reason'}</Text>
                        <TouchableOpacity
                            onPress={() => setReasonModal(false)}
                            style={styles.reasonClose}
                            accessibilityRole="button"
                            accessibilityLabel="Close reason selector"
                        >
                            <Feather name="x" size={20} color={colors.text} />
                        </TouchableOpacity>
                    </View>
                    <ScrollView>
                        {REASONS.map((reason, i) => (
                            <TouchableOpacity key={i} style={styles.reasonItem} onPress={() => handleHelpAction(reason)}>
                                <Text style={styles.reasonText}>{reason}</Text>
                                <Feather name="chevron-right" size={18} color={colors.border} />
                            </TouchableOpacity>
                        ))}
                    </ScrollView>
                </View>
            </Modal>
        </View>
    );
}

const styles = StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    center: { justifyContent: 'center', alignItems: 'center' },
    header: {
        paddingHorizontal: 20, paddingVertical: 14,
        backgroundColor: colors.surface, borderBottomWidth: 1, borderBottomColor: colors.border,
    },
    headerTitle: { fontFamily: Fonts.bold, fontSize: 20, color: colors.text },
    scroll: { paddingBottom: 20 },

    profileCard: {
        flexDirection: 'row', alignItems: 'center', gap: 14,
        backgroundColor: colors.surface, margin: 16, borderRadius: 20, padding: 16,
        borderWidth: 1, borderColor: colors.border,
    },
    avatarBox: {
        width: 56, height: 56, borderRadius: 28,
        backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center', overflow: 'hidden',
    },
    avatarImage: { width: '100%', height: '100%' },
    avatarText: { fontFamily: Fonts.black, fontSize: 22, color: colors.white },
    profileInfo: { flex: 1, gap: 3 },
    driverName: { fontFamily: Fonts.bold, fontSize: 16, color: colors.text },
    driverPhone: { fontFamily: Fonts.regular, fontSize: 13, color: colors.textSecondary },
    verifiedBadge: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 2 },
    verifiedText: { fontFamily: Fonts.medium, fontSize: 12, color: colors.success },
    ratingBadge: { backgroundColor: colors.warningLight, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 5 },
    ratingValue: { fontFamily: Fonts.bold, fontSize: 14, color: colors.orange },

    statsGrid: {
        flexDirection: 'row', backgroundColor: colors.surface, marginHorizontal: 16,
        borderRadius: 18, padding: 16, marginBottom: 12,
        borderWidth: 1, borderColor: colors.border,
    },
    statBox: { flex: 1, alignItems: 'center', gap: 4 },
    statValue: { fontFamily: Fonts.black, fontSize: 22, color: colors.text },
    statLabel: { fontFamily: Fonts.regular, fontSize: 12, color: colors.textMuted, textAlign: 'center' },
    statDivider: { width: 1, backgroundColor: colors.border, marginHorizontal: 8 },

    earningsCard: {
        backgroundColor: colors.successLight, marginHorizontal: 16, borderRadius: 16,
        padding: 16, marginBottom: 12,
    },
    earningsRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    earningsTitle: { flex: 1, fontFamily: Fonts.bold, fontSize: 15, color: colors.success },
    earningsAmount: { fontFamily: Fonts.black, fontSize: 20, color: colors.success },
    earningsNote: { fontFamily: Fonts.regular, fontSize: 12, color: colors.success, marginTop: 4, opacity: 0.8 },

    commissionCard: {
        backgroundColor: colors.surface, marginHorizontal: 16, borderRadius: 18,
        padding: 16, marginBottom: 12, borderWidth: 1, borderColor: colors.border,
    },
    commissionHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 },
    commissionTitleWrap: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    commissionTitle: { fontFamily: Fonts.bold, fontSize: 14, color: colors.text },
    commissionBadge: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999 },
    commissionBadgeText: { fontFamily: Fonts.bold, fontSize: 11 },
    commissionBalance: { fontFamily: Fonts.black, fontSize: 28, color: colors.text, marginBottom: 4 },
    commissionSub: { fontFamily: Fonts.regular, fontSize: 12, color: colors.textSecondary, lineHeight: 17 },
    commissionFooterRow: {
        flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
        marginTop: 10, paddingTop: 10, borderTopWidth: 1, borderTopColor: colors.border,
    },
    commissionMeta: { fontFamily: Fonts.medium, fontSize: 12, color: colors.textMuted },

    menuCard: {
        backgroundColor: colors.surface, marginHorizontal: 16, borderRadius: 18,
        paddingHorizontal: 4, marginBottom: 12,
        borderWidth: 1, borderColor: colors.border,
    },
    menuItem: { flexDirection: 'row', alignItems: 'center', gap: 14, padding: 16, minHeight: 60 },
    menuIconBox: { width: 44, height: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
    menuText: { flex: 1 },
    menuLabel: { fontFamily: Fonts.medium, fontSize: 15, color: colors.text },
    menuSubtitle: { fontFamily: Fonts.regular, fontSize: 12, color: colors.textMuted, marginTop: 1 },
    menuDivider: { height: 1, backgroundColor: colors.border, marginLeft: 70 },

    vehicleCard: {
        backgroundColor: colors.surface, marginHorizontal: 16, borderRadius: 18,
        padding: 16, marginBottom: 12,
        borderWidth: 1, borderColor: colors.border,
    },
    vehicleCardTitle: { fontFamily: Fonts.bold, fontSize: 15, color: colors.text, marginBottom: 12 },
    vehicleRow: {
        flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
        paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: colors.border,
    },
    vehicleKey: { fontFamily: Fonts.regular, fontSize: 14, color: colors.textSecondary },
    vehicleVal: { fontFamily: Fonts.medium, fontSize: 14, color: colors.text },

    logoutBtn: {
        flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, minHeight: 50,
        marginHorizontal: 16, borderRadius: 14, paddingVertical: 14,
        borderWidth: 1.5, borderColor: colors.error, marginBottom: 12,
    },
    logoutText: { fontFamily: Fonts.bold, fontSize: 16, color: colors.error },
    version: { textAlign: 'center', fontFamily: Fonts.regular, fontSize: 12, color: colors.textMuted },
    
    // Help & Support Modal
    modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'flex-end' },
    modalContent: { backgroundColor: colors.surface, borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 24 },
    modalTitle: { fontFamily: Fonts.bold, fontSize: 18, color: colors.text, marginBottom: 20, textAlign: 'center' },
    supportOption: { flexDirection: 'row', alignItems: 'center', backgroundColor: colors.background, padding: 16, borderRadius: 16, marginBottom: 12, borderWidth: 1, borderColor: colors.border },
    supportIconBox: { width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center', marginRight: 14 },
    supportOptionText: { flex: 1, fontFamily: Fonts.medium, fontSize: 15, color: colors.text },
    closeBtn: { marginTop: 10, minHeight: 46, paddingVertical: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.background, borderRadius: 14 },
    closeBtnText: { fontFamily: Fonts.bold, fontSize: 15, color: colors.textSecondary },

    // Reason Modal
    reasonContent: { flex: 1, backgroundColor: colors.background },
    reasonHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20, paddingBottom: 16, borderBottomWidth: 1, borderBottomColor: colors.border },
    reasonTitle: { fontFamily: Fonts.bold, fontSize: 18, color: colors.text },
    reasonClose: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surface, borderRadius: 22 },
    reasonItem: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: 20, borderBottomWidth: 1, borderBottomColor: colors.border, backgroundColor: colors.surface },
    reasonText: { fontFamily: Fonts.medium, fontSize: 15, color: colors.text },
});