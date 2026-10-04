import type { PublicLocale } from './i18n'

const translations = {
  ar: {
    appName: 'حسابي في Cashly', dashboard: 'الرئيسية', orders: 'طلباتي', cashback: 'الكاش باك',
    withdrawals: 'السحوبات', account: 'حسابي', logout: 'تسجيل الخروج', menu: 'فتح القائمة', closeMenu: 'إغلاق القائمة',
    welcome: 'مرحباً بك في Cashly', welcomeText: 'تابع طلباتك وكاش باكك من مكان واحد.',
    available: 'الرصيد المتاح', processing: 'كاش باك قيد المعالجة', total: 'إجمالي الكاش باك', paid: 'تم سحبه',
    myOrders: 'طلباتي', myCashback: 'الكاش باك', myWithdrawals: 'السحوبات', shop: 'تسوّق عبر Cashly',
    shopHint: 'يفتح بوت Cashly لتبدأ من رابط AliExpress المتتبّع.', view: 'عرض',
    ordersTitle: 'طلباتك', ordersIntro: 'طلبات AliExpress المرتبطة بحساب Cashly نفسه.', emptyOrders: 'لا توجد طلبات متتبّعة بعد.',
    order: 'طلب AliExpress', reference: 'المرجع', orderDate: 'التاريخ', status: 'الحالة',
    cashbackTitle: 'رصيد الكاش باك', cashbackIntro: 'قيم دقيقة من حساب Cashly نفسه.', minimum: 'الحد الأدنى الحالي للسحب',
    ready: 'يمكن طلب السحب', notReady: 'لم يصل الرصيد المتاح إلى الحد الأدنى بعد', excluded: 'عناصر بعملة أخرى غير مشمولة في مجموع الدولار',
    withdrawalsTitle: 'سجل السحوبات', withdrawalsIntro: 'عرض فقط في هذه المرحلة. إنشاء السحب سيُضاف لاحقاً.',
    emptyWithdrawals: 'لا توجد سحوبات بعد.', withdrawComing: 'إنشاء السحب عبر الويب قريباً', amount: 'المبلغ', method: 'الطريقة', requestedDate: 'تاريخ الطلب',
    accountTitle: 'حسابك', accountIntro: 'معلومات آمنة ومختصرة عن حساب Cashly.', language: 'اللغة', languageValue: 'العربية',
    languageNote: 'لغة الحساب موحّدة حالياً مع تفضيلك في بوت Cashly. تغييرها عبر الويب سيُضاف في المرحلة التالية.',
    orderCount: 'عدد الطلبات', withdrawalCount: 'عدد السحوبات', noPrivateData: 'لا نعرض معرّفاتك الداخلية أو بيانات الدفع الخاصة.',
    loading: 'جارٍ تحميل حسابك…', loadError: 'تعذّر تحميل البيانات مؤقتاً.', retry: 'إعادة المحاولة',
    signInTitle: 'تابع إلى حسابك في Cashly', signInText: 'سجّل الدخول عبر Telegram للوصول إلى نفس الطلبات والكاش باك.',
    continueTelegram: 'المتابعة عبر Telegram', loginUnavailable: 'تسجيل الدخول عبر الويب غير مفعّل في هذه البيئة بعد.',
    preview: 'معاينة محلية للواجهة — لا توجد بيانات عميل', previous: 'السابق', next: 'التالي', page: 'صفحة', of: 'من',
    status_processing: 'قيد المعالجة', status_available: 'متاح', status_withdrawal_in_progress: 'ضمن سحب جارٍ',
    status_withdrawn: 'تم سحبه', status_not_eligible: 'غير مؤهل', status_mixed: 'حالات متعددة',
    withdrawal_requested: 'تم استلام الطلب', withdrawal_processing: 'قيد المعالجة', withdrawal_paid: 'تم الإرسال',
    withdrawal_unsuccessful: 'لم يكتمل', withdrawal_cancelled: 'ملغى',
    method_usdt: 'USDT', method_mobile_top_up: 'تعبئة الهاتف', method_split: 'طرق متعددة', skip: 'انتقل إلى المحتوى',
  },
  en: {
    appName: 'My Cashly account', dashboard: 'Home', orders: 'My Orders', cashback: 'Cashback',
    withdrawals: 'Withdrawals', account: 'My Account', logout: 'Log out', menu: 'Open menu', closeMenu: 'Close menu',
    welcome: 'Welcome to Cashly', welcomeText: 'Your orders and cashback, together in one place.',
    available: 'Available balance', processing: 'Cashback processing', total: 'Total cashback', paid: 'Withdrawn',
    myOrders: 'My Orders', myCashback: 'My Cashback', myWithdrawals: 'Withdrawals', shop: 'Shop through Cashly',
    shopHint: 'Opens the Cashly bot so you can start with the tracked AliExpress flow.', view: 'View',
    ordersTitle: 'Your orders', ordersIntro: 'AliExpress orders connected to this same Cashly account.', emptyOrders: 'No tracked orders yet.',
    order: 'AliExpress order', reference: 'Reference', orderDate: 'Date', status: 'Status',
    cashbackTitle: 'Your cashback balance', cashbackIntro: 'Exact values from your Cashly account.', minimum: 'Current minimum withdrawal',
    ready: 'Ready to request a withdrawal', notReady: 'Available balance has not reached the minimum yet', excluded: 'Non-USD items excluded from USD totals',
    withdrawalsTitle: 'Withdrawal history', withdrawalsIntro: 'Read-only in this phase. Web withdrawal creation comes next.',
    emptyWithdrawals: 'No withdrawals yet.', withdrawComing: 'Web withdrawals coming next', amount: 'Amount', method: 'Method', requestedDate: 'Requested',
    accountTitle: 'Your account', accountIntro: 'A safe, concise view of your Cashly account.', language: 'Language', languageValue: 'English',
    languageNote: 'Your account language currently follows your Cashly bot preference. Web changes arrive in the next phase.',
    orderCount: 'Tracked orders', withdrawalCount: 'Withdrawals', noPrivateData: 'Internal identity and private payout details are never shown here.',
    loading: 'Loading your account…', loadError: 'We could not load this data right now.', retry: 'Try again',
    signInTitle: 'Continue to your Cashly account', signInText: 'Sign in with Telegram to access the same orders and cashback.',
    continueTelegram: 'Continue with Telegram', loginUnavailable: 'Web sign-in is not configured in this environment yet.',
    preview: 'Local UI preview — no customer data', previous: 'Previous', next: 'Next', page: 'Page', of: 'of',
    status_processing: 'Processing', status_available: 'Available', status_withdrawal_in_progress: 'In a withdrawal',
    status_withdrawn: 'Withdrawn', status_not_eligible: 'Not eligible', status_mixed: 'Multiple states',
    withdrawal_requested: 'Request received', withdrawal_processing: 'Processing', withdrawal_paid: 'Sent',
    withdrawal_unsuccessful: 'Not completed', withdrawal_cancelled: 'Cancelled',
    method_usdt: 'USDT', method_mobile_top_up: 'Mobile top-up', method_split: 'Multiple methods', skip: 'Skip to content',
  },
  fr: {
    appName: 'Mon compte Cashly', dashboard: 'Accueil', orders: 'Mes commandes', cashback: 'Mon cashback',
    withdrawals: 'Retraits', account: 'Mon compte', logout: 'Déconnexion', menu: 'Ouvrir le menu', closeMenu: 'Fermer le menu',
    welcome: 'Bienvenue sur Cashly', welcomeText: 'Vos commandes et votre cashback au même endroit.',
    available: 'Solde disponible', processing: 'Cashback en traitement', total: 'Cashback total', paid: 'Retiré',
    myOrders: 'Mes commandes', myCashback: 'Mon cashback', myWithdrawals: 'Retraits', shop: 'Acheter via Cashly',
    shopHint: 'Ouvre le bot Cashly pour démarrer avec le parcours AliExpress suivi.', view: 'Voir',
    ordersTitle: 'Vos commandes', ordersIntro: 'Les commandes AliExpress liées à ce même compte Cashly.', emptyOrders: 'Aucune commande suivie pour le moment.',
    order: 'Commande AliExpress', reference: 'Référence', orderDate: 'Date', status: 'Statut',
    cashbackTitle: 'Votre solde cashback', cashbackIntro: 'Des montants exacts provenant de votre compte Cashly.', minimum: 'Retrait minimum actuel',
    ready: 'Retrait disponible', notReady: "Le solde disponible n'atteint pas encore le minimum", excluded: 'Éléments hors USD exclus des totaux en USD',
    withdrawalsTitle: 'Historique des retraits', withdrawalsIntro: 'Consultation uniquement. La création de retraits web arrive ensuite.',
    emptyWithdrawals: 'Aucun retrait pour le moment.', withdrawComing: 'Retraits web bientôt disponibles', amount: 'Montant', method: 'Méthode', requestedDate: 'Demandé le',
    accountTitle: 'Votre compte', accountIntro: 'Une vue sûre et concise de votre compte Cashly.', language: 'Langue', languageValue: 'Français',
    languageNote: 'La langue du compte suit actuellement votre préférence dans le bot Cashly. La modification web arrive ensuite.',
    orderCount: 'Commandes suivies', withdrawalCount: 'Retraits', noPrivateData: "Les identifiants internes et données privées de paiement ne sont jamais affichés ici.",
    loading: 'Chargement de votre compte…', loadError: 'Impossible de charger ces données pour le moment.', retry: 'Réessayer',
    signInTitle: 'Accédez à votre compte Cashly', signInText: 'Connectez-vous avec Telegram pour retrouver les mêmes commandes et le même cashback.',
    continueTelegram: 'Continuer avec Telegram', loginUnavailable: "La connexion web n'est pas encore configurée dans cet environnement.",
    preview: 'Aperçu local de l’interface — aucune donnée client', previous: 'Précédent', next: 'Suivant', page: 'Page', of: 'sur',
    status_processing: 'En traitement', status_available: 'Disponible', status_withdrawal_in_progress: 'Dans un retrait',
    status_withdrawn: 'Retiré', status_not_eligible: 'Non éligible', status_mixed: 'Plusieurs états',
    withdrawal_requested: 'Demande reçue', withdrawal_processing: 'En traitement', withdrawal_paid: 'Envoyé',
    withdrawal_unsuccessful: 'Non terminé', withdrawal_cancelled: 'Annulé',
    method_usdt: 'USDT', method_mobile_top_up: 'Recharge mobile', method_split: 'Plusieurs méthodes', skip: 'Aller au contenu',
  },
} as const

export type CustomerAppTextKey = keyof typeof translations.ar

export function appText(locale: PublicLocale, key: CustomerAppTextKey): string {
  return translations[locale][key]
}

export function customerAppTranslationsComplete(): boolean {
  const expected = Object.keys(translations.ar).sort().join('|')
  return (['en', 'fr'] as const).every((locale) => Object.keys(translations[locale]).sort().join('|') === expected)
}
