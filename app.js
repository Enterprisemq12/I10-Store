/**
 * I10-Store — Web App Konsumen Ekosistem Usaha MQ12
 * - Zero-GAS Read dari Firebase RTDB `/usaha_mq12/public` & `/usaha_mq12/stock_lock`
 * - 4 Kategori (Jasa, F&B, Fashion, Produk Digital) dengan aturan ketat 1 CO = 1 Kategori
 * - Jarak kurir lokal via OSRM API + fallback Haversine x 1.25 dari STORE_ORIGIN_COORDS
 * - Checkout Idempotent (`createOrderStore`), QRIS Dinamis + Download PNG, Upload Bukti (<150KB)
 * - Lacak Pesanan 6 Status live + Chat Toko per kategori (`/usaha_mq12/chats/{kategori}/{no_wa}`)
 */
(function (global) {
  'use strict';

  const USAHA_API_URL = 'https://script.google.com/macros/s/AKfycbw5YCQqmrFsBWRXKu77JqeeKj92dtMVY8_HxIajkFoCWfAFyt8ZaYs0_F2t4azc1bcM/exec';
  const FIREBASE_CONFIG = {
    apiKey: 'AIzaSyDfw52YdBs73tVGZG7H5ii5M48fz6HMFhM',
    authDomain: 'datebasement.firebaseapp.com',
    databaseURL: 'https://datebasement-default-rtdb.asia-southeast1.firebasedatabase.app',
    projectId: 'datebasement',
    storageBucket: 'datebasement.firebasestorage.app',
    messagingSenderId: '387412484553',
    appId: '1:387412484553:web:08a24630e0de9158eac818'
  };

  const LS = {
    CART: 'i10_store_cart',
    ORDERS: 'i10_store_orders',
    PROFILE: 'i10_store_profile',
    CUSTOMER: 'i10_store_customer',
    GOOGLE_PENDING: 'i10_store_google_pending',
    IDEM: 'i10_store_idem_key',
    CHAT_CAT: 'i10_store_chat_cat',
    GEO_CACHE: 'i10_store_geo_cache',
    FOOD_LOC: 'i10_store_food_loc'
  };

  const CATEGORIES_META = [
    { key: 'Jasa', label: 'Jasa', icon: 'fa-handshake', unitLabel: 'Slot', aliases: ['jasa', 'service', 'layanan'] },
    { key: 'F&B', label: 'Makanan', icon: 'fa-utensils', unitLabel: 'Porsi', aliases: ['f&b', 'fnb', 'kuliner', 'makanan', 'minuman'] },
    { key: 'Fashion', label: 'Fashion', icon: 'fa-shirt', unitLabel: 'Pcs', aliases: ['fashion', 'busana', 'pakaian', 'apparel'] },
    { key: 'Produk Digital', label: 'Produk Digital', icon: 'fa-bolt', unitLabel: 'Item', aliases: ['produk digital', 'digital', 'ppob', 'voucher', 'ebook'] }
  ];

  const DEFAULT_ORIGIN = { lat: -7.5459, lng: 112.2331, label: 'Toko MQ12 Jombang' };
  const DEFAULT_KURIR = { dasar_km: 3, tarif_dasar: 5000, per_km_berikutnya: 2000, maks_km: 25 };
  const DEFAULT_THEME = {
    primary: '#800000',
    primary_text: '#FFD700',
    secondary: '#000080',
    secondary_text: '#FFFFFF',
    accent: '#FFD700',
    bg: '#F5F5F5',
    surface: '#FFFFFF',
    text_main: '#0F172A',
    text_muted: '#64748B',
    price_text: '#D97706'
  };

  const ORDER_STEPS = ['Menunggu Bayar', 'Menunggu Verifikasi', 'Diproses', 'Dikirim/Siap', 'Selesai'];

  const SAMPLE_PREVIEW_QRIS = '00020101021126570011ID.DANA.WWW011893600915300000000102090000000010303UMI51440014ID.CO.QRIS.WWW0215ID10200000000010303UMI5204549953033605802ID5910USAHA MQ126007JOMBANG6105614116304ABCD';

  const DUMMY_PREVIEW_CATALOG = [
    // --- F&B (tampil sebagai Makanan) ---
    {
      product_id: 'PRV-FNB-001', is_dummy: true, kategori: 'F&B', canonical_category: 'F&B',
      nama_produk: 'Nasi Bakar Ayam Suwir Kemangi', harga_mulai: 22000, berat_gram_default: 0, foto_url: '',
      deskripsi: 'Nasi pulen berbumbu santan rempah pilihan yang dibungkus daun pisang segar dan dibakar hingga harum menggoda. Diisi suwiran daging ayam kampung lembut, daun kemangi wangi, serta sambal terasi rumahan yang pas untuk makan siang keluarga maupun acara pengajian.',
      total_terjual: 128, rating_avg: 4.9, rating_count: 34, skor_rekomendasi: 148,
      recent_reviews: [
        { id_ulasan: 'PRV-R1', tanggal_wib: '2026-12-10 12:15 WIB', nama_pembeli: 'Ustadz Fauzan', no_wa_masked: '0812****321', rating: 5, komentar: 'Aroma daun pisang bakarnya wangi sekali, ayam suwirnya melimpah dan bumbunya meresap.' },
        { id_ulasan: 'PRV-R2', tanggal_wib: '2026-12-12 18:40 WIB', nama_pembeli: 'Ibu Rahmawati', no_wa_masked: '0856****890', rating: 5, komentar: 'Pesan untuk tamu di rumah, datang masih hangat dan sambalnya mantap!' }
      ],
      variants: [{ sku_id: 'PRV-FNB-001-REG', nama_varian: 'Reguler', harga_jual: 22000, stok_tersedia: 15, berat_gram: 0 }]
    },
    {
      product_id: 'PRV-FNB-002', is_dummy: true, kategori: 'F&B', canonical_category: 'F&B',
      nama_produk: 'Kopi Susu Gula Aren 1 Liter', harga_mulai: 65000, berat_gram_default: 0, foto_url: '',
      deskripsi: 'Racikan espresso biji arabika-robusta pilihan yang dipadukan dengan susu segar creamy dan gula aren organik murni tanpa pemanis buatan. Dikemas dalam botol higienis 1 liter untuk 5 hingga 6 gelas saji, cocok menemani kerja, kajian, atau kumpul bersama sahabat.',
      total_terjual: 74, rating_avg: 4.8, rating_count: 19, skor_rekomendasi: 146,
      recent_reviews: [
        { id_ulasan: 'PRV-R3', tanggal_wib: '2026-12-09 09:20 WIB', nama_pembeli: 'Mas Hendra', no_wa_masked: '0813****442', rating: 5, komentar: 'Manis gula arennya pas tidak bikin eneg, kopinya tetap terasa strong.' },
        { id_ulasan: 'PRV-R4', tanggal_wib: '2026-12-11 15:05 WIB', nama_pembeli: 'Nadia Putri', no_wa_masked: '0821****617', rating: 5, komentar: 'Praktis buat stok di kulkas, rasanya konsisten seperti kafe premium.' }
      ],
      variants: [{ sku_id: 'PRV-FNB-002-1L', nama_varian: 'Botol 1 Liter', harga_jual: 65000, stok_tersedia: 8, berat_gram: 0 }]
    },
    {
      product_id: 'PRV-FNB-003', is_dummy: true, kategori: 'F&B', canonical_category: 'F&B',
      nama_produk: 'Paket Nasi Box Kenduri', harga_mulai: 35000, berat_gram_default: 0, foto_url: '',
      deskripsi: 'Paket nasi box komplit berkelas untuk acara tasyakuran, rapat, pengajian, dan santunan. Berisi nasi putih pulen, ayam goreng lengkuas, sambal goreng kentang ati, mie goreng Jawa, acar segar, kerupuk udang, buah pisang, serta kemasan box eksklusif rapi.',
      total_terjual: 210, rating_avg: 5.0, rating_count: 42, skor_rekomendasi: 150,
      recent_reviews: [
        { id_ulasan: 'PRV-R5', tanggal_wib: '2026-12-08 11:30 WIB', nama_pembeli: 'H. Syamsul', no_wa_masked: '0811****775', rating: 5, komentar: 'Order 40 box untuk walimahan, pengiriman tepat waktu dan semua tamu memuji rasanya.' },
        { id_ulasan: 'PRV-R6', tanggal_wib: '2026-12-13 13:10 WIB', nama_pembeli: 'Siti Aminah', no_wa_masked: '0857****209', rating: 5, komentar: 'Porsinya mengenyangkan, lauknya lengkap, dan kemasannya sangat bersih.' }
      ],
      variants: [{ sku_id: 'PRV-FNB-003-BOX', nama_varian: 'Box Komplit', harga_jual: 35000, stok_tersedia: 25, berat_gram: 0 }]
    },
    // --- Fashion ---
    {
      product_id: 'PRV-FSH-001', is_dummy: true, kategori: 'Fashion', canonical_category: 'Fashion',
      nama_produk: 'Kemeja Koko Katun Toyobo', harga_mulai: 145000, berat_gram_default: 400, foto_url: '',
      deskripsi: 'Kemeja koko modern berbahan katun Toyobo Fodu impor yang halus, adem, menyerap keringat, dan tidak mudah kusut. Dijahit dengan standar butik berkancing tersembunyi serta saku dada minimalis sehingga elegan dipakai ibadah Jumat, hari raya, maupun acara formal.',
      total_terjual: 96, rating_avg: 4.9, rating_count: 28, skor_rekomendasi: 148,
      recent_reviews: [
        { id_ulasan: 'PRV-R7', tanggal_wib: '2026-12-10 19:00 WIB', nama_pembeli: 'Ahmad Zaki', no_wa_masked: '0812****884', rating: 5, komentar: 'Kain Toyobonya benar-benar adem dipakai sholat Jumat, jahitan rapi sekali.' },
        { id_ulasan: 'PRV-R8', tanggal_wib: '2026-12-12 20:15 WIB', nama_pembeli: 'Ridwan Kamil', no_wa_masked: '0878****113', rating: 5, komentar: 'Warna Navy-nya pekat mewah, ukuran L pas di badan.' }
      ],
      variants: [
        { sku_id: 'PRV-FSH-001-MP', nama_varian: 'M - Putih', harga_jual: 145000, stok_tersedia: 7, berat_gram: 400 },
        { sku_id: 'PRV-FSH-001-LP', nama_varian: 'L - Putih', harga_jual: 145000, stok_tersedia: 9, berat_gram: 400 },
        { sku_id: 'PRV-FSH-001-XLP', nama_varian: 'XL - Putih', harga_jual: 145000, stok_tersedia: 5, berat_gram: 400 },
        { sku_id: 'PRV-FSH-001-MN', nama_varian: 'M - Navy', harga_jual: 145000, stok_tersedia: 6, berat_gram: 400 },
        { sku_id: 'PRV-FSH-001-LN', nama_varian: 'L - Navy', harga_jual: 145000, stok_tersedia: 10, berat_gram: 400 },
        { sku_id: 'PRV-FSH-001-XLN', nama_varian: 'XL - Navy', harga_jual: 145000, stok_tersedia: 4, berat_gram: 400 }
      ]
    },
    {
      product_id: 'PRV-FSH-002', is_dummy: true, kategori: 'Fashion', canonical_category: 'Fashion',
      nama_produk: 'Gamis Syari Ceruty Premium', harga_mulai: 210000, berat_gram_default: 550, foto_url: '',
      deskripsi: 'Gamis syari anggun menggunakan kain Ceruty Babydoll premium full furing katun rayon yang jatuh melambai dan tidak menerawang. Dilengkapi resleting depan busui friendly, manset kancing wudhu friendly, serta potongan A-line yang nyaman dipakai sepanjang hari.',
      total_terjual: 64, rating_avg: 4.9, rating_count: 21, skor_rekomendasi: 148,
      recent_reviews: [
        { id_ulasan: 'PRV-R9', tanggal_wib: '2026-12-09 16:45 WIB', nama_pembeli: 'Ummu Salma', no_wa_masked: '0852****904', rating: 5, komentar: 'Jatuh bahannya cantik banget, furingnya dingin dan warna Maroon-nya anggun.' },
        { id_ulasan: 'PRV-R10', tanggal_wib: '2026-12-13 10:12 WIB', nama_pembeli: 'Dewi Lestari', no_wa_masked: '0819****530', rating: 5, komentar: 'Jahitan rapi, tidak menerawang sama sekali, sangat layak beli lagi.' }
      ],
      variants: [
        { sku_id: 'PRV-FSH-002-MM', nama_varian: 'M - Maroon', harga_jual: 210000, stok_tersedia: 6, berat_gram: 550 },
        { sku_id: 'PRV-FSH-002-LM', nama_varian: 'L - Maroon', harga_jual: 210000, stok_tersedia: 8, berat_gram: 550 },
        { sku_id: 'PRV-FSH-002-MH', nama_varian: 'M - Hitam', harga_jual: 210000, stok_tersedia: 5, berat_gram: 550 },
        { sku_id: 'PRV-FSH-002-LH', nama_varian: 'L - Hitam', harga_jual: 210000, stok_tersedia: 7, berat_gram: 550 }
      ]
    },
    {
      product_id: 'PRV-FSH-003', is_dummy: true, kategori: 'Fashion', canonical_category: 'Fashion',
      nama_produk: 'Sarung Tenun Motif Klasik', harga_mulai: 95000, berat_gram_default: 350, foto_url: '',
      deskripsi: 'Sarung tenun tradisional bermotif klasik elegan dari benang katun pilihan yang lembut, padat, dan awet meski sering dicuci. Cocok untuk ibadah harian, santri pondok pesantren, maupun hantaran hadiah dengan kemasan dus eksklusif siap diberikan.',
      total_terjual: 112, rating_avg: 4.8, rating_count: 25, skor_rekomendasi: 146,
      recent_reviews: [
        { id_ulasan: 'PRV-R11', tanggal_wib: '2026-12-11 08:50 WIB', nama_pembeli: 'Gus Arif', no_wa_masked: '0815****661', rating: 5, komentar: 'Tenunannya rapat dan lembut di kulit, motif klasiknya berwibawa.' },
        { id_ulasan: 'PRV-R12', tanggal_wib: '2026-12-13 14:22 WIB', nama_pembeli: 'Pak Slamet', no_wa_masked: '0858****349', rating: 5, komentar: 'Harga ramah tapi kualitas setara sarung mahal, puas sekali.' }
      ],
      variants: [{ sku_id: 'PRV-FSH-003-STD', nama_varian: 'Standar', harga_jual: 95000, stok_tersedia: 18, berat_gram: 350 }]
    },
    // --- Jasa ---
    {
      product_id: 'PRV-JSA-001', is_dummy: true, kategori: 'Jasa', canonical_category: 'Jasa',
      nama_produk: 'Jasa Desain Logo & Kemasan UMKM', harga_mulai: 150000, berat_gram_default: 0, foto_url: '',
      deskripsi: 'Layanan desain profesional khusus UMKM dan unit usaha jamaah meliputi pembuatan logo eksklusif, desain label kemasan/stiker siap cetak, serta panduan warna merek. Termasuk 2 opsi konsep awal, 3 kali revisi minor, dan file master resolusi tinggi (PNG, PDF, SVG).',
      total_terjual: 41, rating_avg: 5.0, rating_count: 16, skor_rekomendasi: 141,
      recent_reviews: [
        { id_ulasan: 'PRV-R13', tanggal_wib: '2026-12-07 17:10 WIB', nama_pembeli: 'Owner Dapur Barokah', no_wa_masked: '0812****419', rating: 5, komentar: 'Desain label kemasan kami jadi terlihat naik kelas dan penjualan ikut meningkat!' },
        { id_ulasan: 'PRV-R14', tanggal_wib: '2026-12-12 11:05 WIB', nama_pembeli: 'Mas Yusuf', no_wa_masked: '0822****980', rating: 5, komentar: 'Komunikasi cepat, revisi dilayani dengan sabar dan hasilnya sangat memuaskan.' }
      ],
      variants: [{ sku_id: 'PRV-JSA-001-SLT', nama_varian: 'Slot Paket UMKM', harga_jual: 150000, stok_tersedia: 5, berat_gram: 0 }]
    },
    {
      product_id: 'PRV-JSA-002', is_dummy: true, kategori: 'Jasa', canonical_category: 'Jasa',
      nama_produk: 'Jasa Servis & Cuci AC Rumah', harga_mulai: 75000, berat_gram_default: 0, foto_url: '',
      deskripsi: 'Layanan pembersihan menyeluruh unit AC split indoor dan outdoor (0.5 PK hingga 2 PK) oleh teknisi amanah berpengalaman. Mencakup cuci filter, pembersihan saluran pembuangan anti bocor, pengecekan tekanan freon, serta garansi kebersihan kerja rapi tanpa mengotori ruangan.',
      total_terjual: 58, rating_avg: 4.9, rating_count: 22, skor_rekomendasi: 148,
      recent_reviews: [
        { id_ulasan: 'PRV-R15', tanggal_wib: '2026-12-10 14:30 WIB', nama_pembeli: 'Pak Wahyu', no_wa_masked: '0813****508', rating: 5, komentar: 'Teknisinya datang tepat waktu, pengerjaan bersih dan AC langsung dingin lagi.' },
        { id_ulasan: 'PRV-R16', tanggal_wib: '2026-12-13 09:45 WIB', nama_pembeli: 'Ibu Laila', no_wa_masked: '0856****172', rating: 5, komentar: 'Sangat amanah, tidak mengada-ada tambah freon kalau memang masih penuh.' }
      ],
      variants: [{ sku_id: 'PRV-JSA-002-SLT', nama_varian: 'Slot Kunjungan', harga_jual: 75000, stok_tersedia: 6, berat_gram: 0 }]
    },
    // --- Produk Digital ---
    {
      product_id: 'PRV-DIG-001', is_dummy: true, kategori: 'Produk Digital', canonical_category: 'Produk Digital',
      nama_produk: 'Template Spreadsheet HPP & Laba Rugi Usaha', harga_mulai: 49000, berat_gram_default: 0, foto_url: '',
      deskripsi: 'Template Excel & Google Sheets siap pakai untuk menghitung HPP per resep/produk, simulasi BEP balik modal, pencatatan arus kas harian, hingga laporan laba rugi otomatis lengkap dengan grafik dashboard. Dilengkapi video panduan singkat sehingga mudah dipakai pemula.',
      total_terjual: 87, rating_avg: 4.9, rating_count: 29, skor_rekomendasi: 148,
      recent_reviews: [
        { id_ulasan: 'PRV-R17', tanggal_wib: '2026-12-09 21:00 WIB', nama_pembeli: 'Mba Rina', no_wa_masked: '0821****305', rating: 5, komentar: 'Rumusnya otomatis semua, sangat membantu mengatur keuangan warung kami.' },
        { id_ulasan: 'PRV-R18', tanggal_wib: '2026-12-12 13:55 WIB', nama_pembeli: 'Kang Dani', no_wa_masked: '0877****814', rating: 5, komentar: 'Pengiriman link instan ke email dan panduan videonya jelas sekali.' }
      ],
      variants: [{ sku_id: 'PRV-DIG-001-LIC', nama_varian: 'Lisensi Personal', harga_jual: 49000, stok_tersedia: 99, berat_gram: 0 }]
    },
    {
      product_id: 'PRV-DIG-002', is_dummy: true, kategori: 'Produk Digital', canonical_category: 'Produk Digital',
      nama_produk: 'Paket Template Konten Promosi UMKM', harga_mulai: 39000, berat_gram_default: 0, foto_url: '',
      deskripsi: 'Koleksi 120+ template desain siap edit di Canva (versi gratis) untuk feed Instagram, story WhatsApp, katalog harga produk, serta banner promo hari besar Islam. Cukup ganti foto dan teks dalam hitungan menit agar promosi usaha Anda tampil profesional setiap hari.',
      total_terjual: 63, rating_avg: 4.8, rating_count: 18, skor_rekomendasi: 146,
      recent_reviews: [
        { id_ulasan: 'PRV-R19', tanggal_wib: '2026-12-11 19:25 WIB', nama_pembeli: 'Admin Koperasi', no_wa_masked: '0812****659', rating: 5, komentar: 'Hemat waktu banget bikin poster promo harian, desainnya estetik dan Islami.' },
        { id_ulasan: 'PRV-R20', tanggal_wib: '2026-12-13 16:40 WIB', nama_pembeli: 'Salsa Bila', no_wa_masked: '0857****924', rating: 5, komentar: 'Bisa diedit langsung dari HP pakai Canva gratisan, mantap!' }
      ],
      variants: [{ sku_id: 'PRV-DIG-002-LIC', nama_varian: '120+ Template Canva', harga_jual: 39000, stok_tersedia: 99, berat_gram: 0 }]
    }
  ];

  const state = {
    view: 'catalog', // catalog | detail | track | chat
    activeCategory: 'ALL',
    sortBy: 'recommended', // recommended | sold | price_asc | price_desc
    searchQuery: '',
    fbConnected: false,
    config: {},
    theme: Object.assign({}, DEFAULT_THEME),
    visibleCategories: { 'Jasa': true, 'F&B': true, 'Fashion': true, 'Produk Digital': true },
    tarifKurir: Object.assign({}, DEFAULT_KURIR),
    originCoords: Object.assign({}, DEFAULT_ORIGIN),
    products: [],
    merchants: {},
    hideDummyLocal: false,
    stockLocks: {},
    selectedVariantByProd: {},
    foodSubCategory: 'ALL',
    foodLocation: { lat: '', lng: '', label: '', isLuarKota: false, loading: false },
    myMitra: null,
    myMitraMenus: [],
    myMitraOrders: [],
    myMitraWallet: { belum_cair: 0, sudah_cair: 0, total_kotor: 0, total_fee: 0, persen_fee_platform: 10 },
    mitraModal: { tab: 'menus', loading: false, saving: false, resubmitMode: false, error: '', fotoBase64: '', fotoPreview: '', editMenuId: '' },
    mitraLiveRef: null,
    trackedOrderPublicRef: null,
    notifState: { items: [], unreadCount: 0, drawerOpen: false },
    mobileInputFocused: false,
    swRegistration: null,
    cart: [], // [{ product_id, sku_id, nama_produk, nama_varian, kategori, harga_jual, berat_gram, qty, foto_url }]
    profile: { nama: '', wa: '', email: '', alamat: '', kota: '', lat: '', lng: '' },
    customer: null,
    pendingCheckoutAfterAuth: false,
    authModal: {
      tab: 'login', // login | register | login_otp | reset
      keepLoggedIn: true,
      showPwd: false,
      submitting: false,
      error: '',
      // Progressive 2-step Register
      regStep: 1,
      regNama: '',
      regEmail: '',
      regCc: '+62',
      regPhone: '',
      regPhoneErr: '',
      // Shared Auth OTP (register step 2 / login_otp / reset)
      otpSent: false,
      otpEmail: '',
      otpDigits: ['', '', '', '', '', ''],
      otpRemaining: 0,
      otpTimer: null
    },
    acctModal: {
      section: 'profile', // profile | email | pin
      avatarPreview: '',
      avatarBase64: '',
      avatarSizeKb: 0,
      savingProfile: false,
      otpSent: false,
      otpEmail: '',
      otpRemaining: 0,
      otpTimer: null,
      otpDigits: ['', '', '', '', '', ''],
      sendingOtp: false,
      verifyingOtp: false,
      savingPin: false,
      error: ''
    },
    checkout: {
      deliveryMethod: 'AMBIL_SENDIRI', // AMBIL_SENDIRI | KURIR_LOKAL | EKSPEDISI | DIGITAL
      distanceKm: 0,
      distanceSource: '',
      localShippingCost: 0,
      expQuotes: [],
      selectedQuoteIdx: 0,
      loadingQuotes: false,
      submitting: false,
      catatan: ''
    },
    activePaymentOrder: null,
    myOrders: [],
    trackedOrderId: '',
    trackedOrderData: null,
    trackedOrderLiveRef: null,
    trackStatusTab: 'ALL',
    variantSheet: { productId: '', skuId: '', qty: 1 },
    detail: {
      productId: '',
      skuId: '',
      qty: 1,
      note: '',
      descExpanded: false,
      reviewOrderOrWa: '',
      reviewName: '',
      reviewRating: 5,
      reviewComment: '',
      reviewSubmitting: false
    },
    countdownTimer: null,
    chatCategory: 'F&B',
    chatMessages: [],
    chatRef: null,
    chatSending: false
  };

  let db = null;

  /* ==================== UTILITIES ==================== */

  function lsGet(key, fallback) {
    try { const raw = localStorage.getItem(key); return raw ? JSON.parse(raw) : fallback; } catch (e) { return fallback; }
  }
  function lsSet(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); } catch (e) {}
  }
  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  /* ==================== KAMUS IKON VEKTOR RINGAN (< 2 KB) ==================== */
  const SVG_ICONS = {
    bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
    cart: '<circle cx="8" cy="21" r="1"/><circle cx="19" cy="21" r="1"/><path d="M2.05 2.05h2l2.66 12.42a2 2 0 0 0 2 1.58h9.78a2 2 0 0 0 1.95-1.57l1.65-7.43H5.12"/>',
    home: '<path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/>',
    package: '<path d="m7.5 4.27 9 5.15"/><path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><path d="m3.3 7 8.7 5 8.7-5"/><path d="M12 22V12"/>',
    message: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
    user: '<path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
    locate: '<line x1="2" x2="5" y1="12" y2="12"/><line x1="19" x2="22" y1="12" y2="12"/><line x1="12" x2="12" y1="2" y2="5"/><line x1="12" x2="12" y1="19" y2="22"/><circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2"/>',
    pin: '<path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/>',
    note: '<path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/>',
    store: '<path d="m2 7 4.41-4.41A2 2 0 0 1 7.83 2h8.34a2 2 0 0 1 1.42.59L22 7"/><path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"/><path d="M15 22v-4a2 2 0 0 0-2-2h-2a2 2 0 0 0-2 2v4"/><path d="M2 7h20"/>',
    bolt: '<polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/>',
    clock: '<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>',
    shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10"/>',
    flask: '<path d="M9 3h6"/><path d="M10 3v6.5L4.5 19a2 2 0 0 0 1.7 3h11.6a2 2 0 0 0 1.7-3L14 9.5V3"/>',
    plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
    sliders: '<line x1="4" x2="20" y1="6" y2="6"/><line x1="4" x2="20" y1="12" y2="12"/><line x1="4" x2="20" y1="18" y2="18"/><circle cx="9" cy="6" r="2"/><circle cx="15" cy="12" r="2"/><circle cx="10" cy="18" r="2"/>',
    star: '<polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>',
    x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
    arrowRight: '<path d="M5 12h14"/><path d="m12 5 7 7-7 7"/>',
    volume: '<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/>',
    bike: '<circle cx="5.5" cy="17.5" r="3.5"/><circle cx="18.5" cy="17.5" r="3.5"/><path d="M15 6a1 1 0 1 0 0-2 1 1 0 0 0 0 2zm-3 11.5V14l-3-3 4-3 2 3h2"/>',
    alert: '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><path d="M12 9v4"/><path d="M12 17h.01"/>'
  };

  function svgIcon(name, cls) {
    const body = SVG_ICONS[name] || SVG_ICONS.store;
    return `<svg class="${cls || 'w-4 h-4 shrink-0'}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
  }
  function esc(str) {
    return escapeHtml(str);
  }
  function formatTerjualKategori(kat, qty) {
    const q = Math.max(0, Math.floor(Number(qty) || 0));
    const low = String(kat || '').trim().toLowerCase();
    if (low === 'f&b' || low === 'fnb' || low.indexOf('kuliner') !== -1 || low.indexOf('makan') !== -1) {
      return `Terjual ${q} porsi`;
    }
    if (low.indexOf('jasa') !== -1 || low.indexOf('service') !== -1 || low.indexOf('layanan') !== -1) {
      return `Dipesan ${q} kali`;
    }
    if (low.indexOf('digital') !== -1 || low.indexOf('ppob') !== -1) {
      return `Terjual ${q} lisensi`;
    }
    return `Terjual ${q} pcs`;
  }
  function getCategoryDisplayName(slug) {
    const raw = String(slug == null ? '' : slug).trim();
    const low = raw.toLowerCase();
    if (!low || low === 'all' || low === 'semua' || low === 'semua kategori') return 'Semua';
    if (low === 'fnb' || low === 'f&b' || low.indexOf('kuliner') !== -1 || low.indexOf('makan') !== -1) return 'Makanan';
    if (low === 'fashion' || low.indexOf('busana') !== -1 || low.indexOf('pakaian') !== -1) return 'Fashion';
    if (low === 'jasa' || low.indexOf('service') !== -1 || low.indexOf('layanan') !== -1) return 'Jasa';
    if (low === 'digital' || low.indexOf('digital') !== -1 || low.indexOf('ppob') !== -1) return 'Produk Digital';
    return raw;
  }
  function buildSymmetricalCategories(activeCats) {
    const list = Array.isArray(activeCats) ? activeCats.slice() : [];
    const mid = Math.ceil(list.length / 2);
    const left = list.slice(0, mid);
    const right = list.slice(mid);
    return left.concat([{ key: 'ALL', label: getCategoryDisplayName('ALL'), icon: 'fa-border-all' }], right);
  }
  global.escapeHtml = escapeHtml;
  global.formatTerjualKategori = formatTerjualKategori;
  global.getCategoryDisplayName = getCategoryDisplayName;
  function formatRupiah(n) {
    return new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(Math.round(Number(n) || 0));
  }
  function parseRupiah(val) {
    return Number(String(val || '').replace(/[^\d-]/g, '')) || 0;
  }
  function rp(val) {
    return formatRupiah(val);
  }
  global.formatRupiah = formatRupiah;
  global.parseRupiah = parseRupiah;
  function safeJson(val, fb) {
    if (val == null || val === '') return fb;
    if (typeof val === 'object') return val;
    try { return JSON.parse(String(val)); } catch (e) { return fb; }
  }
  function normPhone(p) {
    let d = String(p || '').replace(/[^\d]/g, '');
    if (d.startsWith('0')) d = '62' + d.slice(1);
    return d;
  }
  function canonicalCategory(rawCat) {
    const low = String(rawCat || '').trim().toLowerCase();
    for (let i = 0; i < CATEGORIES_META.length; i++) {
      const c = CATEGORIES_META[i];
      if (c.aliases.some((a) => low === a || low.indexOf(a) !== -1)) return c.key;
    }
    return String(rawCat || 'Fashion').trim();
  }
  function fbSafeKey(k) {
    return String(k || 'unknown').trim().replace(/[.#$\[\]\/]/g, '_');
  }

  let toastTimer = null;
  function showToast(msg, type) {
    const el = document.getElementById('store-toast');
    if (!el) return;
    const styles = {
      success: 'bg-emerald-700 text-white border border-emerald-400',
      error: 'bg-rose-700 text-white border border-rose-400',
      warning: 'bg-amber-400 text-[#000080] border border-amber-600',
      info: 'bg-[#000080] text-[#FFD700] border border-[#FFD700]'
    };
    el.className = 'fixed top-16 left-1/2 -translate-x-1/2 z-[70] px-4 py-2.5 rounded-2xl text-xs font-extrabold shadow-xl max-w-[92vw] text-center ' + (styles[type] || styles.info);
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add('hidden'), 3500);
  }

  async function apiGet(params) {
    const qs = new URLSearchParams(params).toString();
    const resp = await fetch(USAHA_API_URL + '?' + qs, { method: 'GET', redirect: 'follow' });
    const data = await resp.json();
    if (!data || data.ok === false) throw new Error((data && data.error) || 'Gagal mengambil data.');
    return data;
  }

  async function apiPost(payload) {
    const resp = await fetch(USAHA_API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload),
      redirect: 'follow'
    });
    const text = await resp.text();
    let data = null;
    try { data = JSON.parse(text); } catch (e) { throw new Error('Respons server tidak valid.'); }
    if (!data || data.ok === false) throw new Error((data && data.error) || 'Permintaan gagal diproses.');
    return data;
  }

  /* ==================== CANVAS IMAGE COMPRESSION (< 150 KB, max 900px, JPEG 0.68) ==================== */

  function compressImageFile(file, maxWidth, quality, maxBytes) {
    const targetW = maxWidth || 900;
    const startQ = quality || 0.68;
    const limitBytes = maxBytes || (150 * 1024);

    return new Promise((resolve, reject) => {
      if (!file || !file.type.startsWith('image/')) {
        reject(new Error('File harus berupa gambar (JPG/PNG/WebP).'));
        return;
      }
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('Gagal membaca file gambar.'));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error('Format gambar tidak didukung.'));
        img.onload = () => {
          let w = img.width;
          let h = img.height;
          if (w > targetW) {
            h = Math.round((h * targetW) / w);
            w = targetW;
          }
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, w, h);
          ctx.drawImage(img, 0, 0, w, h);

          let q = startQ;
          let dataUrl = canvas.toDataURL('image/jpeg', q);
          let approxBytes = Math.ceil((dataUrl.length - 23) * 0.75);

          while (approxBytes > limitBytes && q > 0.3) {
            q = Math.max(0.3, q - 0.1);
            dataUrl = canvas.toDataURL('image/jpeg', q);
            approxBytes = Math.ceil((dataUrl.length - 23) * 0.75);
          }

          resolve({
            dataUrl: dataUrl,
            sizeKb: Math.round(approxBytes / 1024),
            width: w,
            height: h
          });
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  /* ==================== DISTANCE CALC: OSRM + HAVERSINE x 1.25 ==================== */

  function haversineRoadKm(lat1, lng1, lat2, lng2) {
    const toRad = (deg) => (deg * Math.PI) / 180;
    const R = 6371;
    const dLat = toRad(lat2 - lat1);
    const dLng = toRad(lng2 - lng1);
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
    const straightKm = 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return Math.round(straightKm * 1.25 * 100) / 100; // Faktor jalan 1.25x
  }

  async function computeDistanceKm(destLat, destLng) {
    const o = state.originCoords || DEFAULT_ORIGIN;
    const url = `https://router.project-osrm.org/route/v1/driving/${o.lng},${o.lat};${destLng},${destLat}?overview=false`;
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 5000);
      const resp = await fetch(url, { signal: ctrl.signal });
      clearTimeout(timer);
      if (resp.ok) {
        const json = await resp.json();
        if (json && json.routes && json.routes[0] && json.routes[0].distance >= 0) {
          const km = Math.round((json.routes[0].distance / 1000) * 100) / 100;
          return { km, source: 'OSRM' };
        }
      }
    } catch (e) {}
    return { km: haversineRoadKm(o.lat, o.lng, destLat, destLng), source: 'Haversine x1.25' };
  }

  function calculateLocalCourierFee(distanceKm) {
    const t = state.tarifKurir || DEFAULT_KURIR;
    const km = Math.max(0, Number(distanceKm) || 0);
    if (km > t.maks_km) {
      return { allowed: false, fee: 0, reason: `Jarak (${km} km) melebihi batas kurir lokal (${t.maks_km} km).` };
    }
    const extraKm = Math.max(0, Math.ceil(km - t.dasar_km));
    const fee = t.tarif_dasar + extraKm * t.per_km_berikutnya;
    return { allowed: true, fee, reason: '' };
  }

  /* ==================== FIREBASE ZERO-GAS READ ==================== */

  function applyConfigToTheme(cfg) {
    state.config = cfg || {};
    const validHex = (v, fb) => (/^#[0-9A-Fa-f]{6}$/.test(String(v || '').trim()) ? String(v).trim().toUpperCase() : fb);
    const fullCfg = safeJson(cfg.STORE_THEME_CONFIG, null);
    const pal = safeJson(cfg.THEME_PALETTE, null);
    const src = (fullCfg && typeof fullCfg === 'object') ? fullCfg : (pal && typeof pal === 'object' ? pal : {});

    const nextTheme = {};
    Object.keys(DEFAULT_THEME).forEach((k) => {
      nextTheme[k] = validHex(src[k], DEFAULT_THEME[k]);
    });
    state.theme = nextTheme;

    const root = document.documentElement;
    root.style.setProperty('--store-primary', nextTheme.primary);
    root.style.setProperty('--store-primary-text', nextTheme.primary_text);
    root.style.setProperty('--store-secondary', nextTheme.secondary);
    root.style.setProperty('--store-secondary-text', nextTheme.secondary_text);
    root.style.setProperty('--store-accent', nextTheme.accent);
    const accHex = nextTheme.accent.replace('#', '');
    const accLum = (parseInt(accHex.slice(0, 2), 16) * 299 + parseInt(accHex.slice(2, 4), 16) * 587 + parseInt(accHex.slice(4, 6), 16) * 114) / 1000;
    root.style.setProperty('--store-accent-text', accLum > 145 ? nextTheme.secondary : '#FFFFFF');
    root.style.setProperty('--store-bg', nextTheme.bg);
    root.style.setProperty('--store-surface', nextTheme.surface);
    root.style.setProperty('--store-text-main', nextTheme.text_main);
    root.style.setProperty('--store-text-muted', nextTheme.text_muted);
    root.style.setProperty('--store-price-text', nextTheme.price_text);
    root.style.setProperty('--i10-primary', nextTheme.primary);
    root.style.setProperty('--i10-secondary', nextTheme.secondary);
    root.style.setProperty('--i10-accent', nextTheme.accent);

    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) metaTheme.setAttribute('content', nextTheme.primary);

    // Visible categories
    const visRaw = cfg.VISIBLE_CATEGORIES || cfg.KATEGORI_AKTIF;
    if (visRaw) {
      const parsed = safeJson(visRaw, null);
      const nextVis = { 'Jasa': true, 'F&B': true, 'Fashion': true, 'Produk Digital': true };
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        CATEGORIES_META.forEach((c) => {
          if (parsed[c.key] !== undefined) nextVis[c.key] = Boolean(parsed[c.key]);
        });
      } else {
        const list = Array.isArray(parsed)
          ? parsed.map((x) => String(x).toLowerCase())
          : String(visRaw).split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
        CATEGORIES_META.forEach((c) => {
          nextVis[c.key] = c.aliases.some((a) => list.includes(a));
        });
      }
      state.visibleCategories = nextVis;
      if (state.activeCategory !== 'ALL' && state.visibleCategories[state.activeCategory] === false) {
        state.activeCategory = 'ALL';
      }
    }

    // Tarif kurir lokal
    const kurRaw = safeJson(cfg.TARIF_KURIR_LOKAL, null);
    if (kurRaw && typeof kurRaw === 'object') {
      state.tarifKurir = {
        dasar_km: Number(kurRaw.dasar_km ?? DEFAULT_KURIR.dasar_km),
        tarif_dasar: Number(kurRaw.tarif_dasar ?? DEFAULT_KURIR.tarif_dasar),
        per_km_berikutnya: Number(kurRaw.per_km_berikutnya ?? DEFAULT_KURIR.per_km_berikutnya),
        maks_km: Number(kurRaw.maks_km ?? DEFAULT_KURIR.maks_km)
      };
    }

    // Origin coords
    const origRaw = safeJson(cfg.STORE_ORIGIN_COORDS, null);
    if (origRaw && origRaw.lat && origRaw.lng) {
      state.originCoords = { lat: Number(origRaw.lat), lng: Number(origRaw.lng), label: origRaw.label || 'Toko MQ12' };
    } else if (typeof cfg.STORE_ORIGIN_COORDS === 'string' && cfg.STORE_ORIGIN_COORDS.includes(',')) {
      const [la, ln] = cfg.STORE_ORIGIN_COORDS.split(',').map(Number);
      if (!isNaN(la) && !isNaN(ln)) state.originCoords = { lat: la, lng: ln, label: 'Toko MQ12' };
    }

    // Header UI updates
    const brandEl = document.getElementById('store-brand-name');
    if (brandEl && cfg.NAMA_USAHA) brandEl.textContent = cfg.NAMA_USAHA;
    const statusEl = document.getElementById('store-status-pill');
    if (statusEl) {
      const stStr = String(cfg.STATUS_TOKO || 'BUKA').toUpperCase();
      statusEl.textContent = stStr;
      statusEl.className = 'px-2 py-0.5 rounded-full text-[10px] font-extrabold shrink-0 ' +
        (stStr === 'BUKA' ? 'bg-emerald-500/25 text-emerald-100 border border-emerald-300/40' : 'bg-rose-500/30 text-rose-100 border border-rose-300/50');
    }
    const verEl = document.getElementById('store-config-ver');
    if (verEl) verEl.textContent = 'v' + (cfg.CONFIG_VERSION || 1);
    const bannerEl = document.getElementById('store-banner-text');
    if (bannerEl && cfg.ANNOUNCEMENT_BANNER) bannerEl.textContent = cfg.ANNOUNCEMENT_BANNER;
    const hoursEl = document.getElementById('store-hours-text');
    if (hoursEl && cfg.JAM_OPERASIONAL) hoursEl.textContent = cfg.JAM_OPERASIONAL;
  }

  function getLiveStock(skuId, fallbackStok) {
    const node = state.stockLocks[fbSafeKey(skuId)] || state.stockLocks[skuId];
    if (node && node.stok_tersedia !== undefined) return Math.max(0, Number(node.stok_tersedia) || 0);
    if (node && node.stok_fisik !== undefined) return Math.max(0, (Number(node.stok_fisik) || 0) - (Number(node.stok_terkunci) || 0));
    return Math.max(0, Number(fallbackStok) || 0);
  }

  function initFirebase() {
    if (!global.firebase) return;
    if (!firebase.apps.length) firebase.initializeApp(FIREBASE_CONFIG);
    db = firebase.database();

    // Tangkap hasil redirect Google Login pada browser mobile
    if (typeof firebase.auth === 'function') {
      firebase.auth().getRedirectResult().then((result) => {
        if (result && result.user) {
          let pendingMeta = null;
          try {
            pendingMeta = JSON.parse(sessionStorage.getItem(LS.GOOGLE_PENDING) || localStorage.getItem(LS.GOOGLE_PENDING) || 'null');
            sessionStorage.removeItem(LS.GOOGLE_PENDING);
            localStorage.removeItem(LS.GOOGLE_PENDING);
          } catch (e) {}
          if (pendingMeta && pendingMeta.pendingCheckout) state.pendingCheckoutAfterAuth = true;
          if (pendingMeta && pendingMeta.keepLoggedIn !== undefined) state.authModal.keepLoggedIn = Boolean(pendingMeta.keepLoggedIn);
          completeGoogleUserSignIn(result.user);
        }
      }).catch((err) => {
        if (err && err.code && err.code !== 'auth/no-auth-event') {
          showToast(mapGoogleAuthError(err), 'error');
        }
      });
    }

    db.ref('.info/connected').on('value', (snap) => {
      state.fbConnected = Boolean(snap.val());
      const dot = document.getElementById('rtdb-status-dot');
      if (dot) {
        dot.innerHTML = state.fbConnected
          ? '<span class="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse"></span>Realtime Live'
          : '<span class="w-1.5 h-1.5 rounded-full bg-amber-300"></span>Menyambungkan...';
      }
    });

    // Zero-GAS Read #1: /usaha_mq12/public
    db.ref('usaha_mq12/public').on('value', async (snap) => {
      const val = snap.val();
      if (val && typeof val === 'object') {
        if (val.config) applyConfigToTheme(val.config);
        if (val.merchants && typeof val.merchants === 'object') {
          state.merchants = val.merchants;
        }
        const prods = Array.isArray(val.products) ? val.products : Object.values(val.products || {});
        state.products = prods.map((p) => ({
          ...p,
          id_lapak: String(p.id_lapak || 'LAPAK_PUSAT'),
          nama_lapak: String(p.nama_lapak || 'Toko Resmi MQ12'),
          canonical_category: canonicalCategory(p.kategori),
          total_terjual: Math.max(0, Number(p.total_terjual) || 0),
          rating_avg: Number(p.rating_avg) || 0,
          rating_count: Math.max(0, Number(p.rating_count) || 0),
          skor_rekomendasi: Number(p.skor_rekomendasi) || 0,
          recent_reviews: Array.isArray(p.recent_reviews) ? p.recent_reviews : Object.values(p.recent_reviews || {}),
          variants: Array.isArray(p.variants) ? p.variants : Object.values(p.variants || {})
        }));
        renderMain();
      } else {
        // Fallback hanya jika node Firebase benar-benar kosong saat pertama kali
        try {
          const res = await apiGet({ action: 'getPublicState' });
          if (res.data) {
            if (res.data.config) applyConfigToTheme(res.data.config);
            state.products = (res.data.products || []).map((p) => ({
              ...p,
              canonical_category: canonicalCategory(p.kategori),
              total_terjual: Math.max(0, Number(p.total_terjual) || 0),
              rating_avg: Number(p.rating_avg) || 0,
              rating_count: Math.max(0, Number(p.rating_count) || 0),
              skor_rekomendasi: Number(p.skor_rekomendasi) || 0,
              recent_reviews: Array.isArray(p.recent_reviews) ? p.recent_reviews : [],
              variants: Array.isArray(p.variants) ? p.variants : []
            }));
          }
        } catch (e) {}
        renderMain();
      }
    });

    // Zero-GAS Read #2: /usaha_mq12/stock_lock
    db.ref('usaha_mq12/stock_lock').on('value', (snap) => {
      state.stockLocks = snap.val() || {};
      if (state.view === 'catalog') renderMain();
    });

    // Bind notifikasi realtime & cek status kedai jika sudah login
    syncCustomerNotifications();
    if (state.customer && state.customer.id_pelanggan) {
      fetchMyMitraSilent();
    }
  }

  /* ==================== CART & 1 CO = 1 KATEGORI ==================== */

  function saveCart() {
    lsSet(LS.CART, state.cart);
    updateCartBadges();
  }

  function updateCartBadges() {
    const count = state.cart.reduce((a, b) => a + b.qty, 0);
    const b1 = document.getElementById('header-cart-badge');
    const bFab = document.getElementById('fab-cart-badge');
    if (b1) b1.textContent = count;
    if (bFab) bFab.textContent = count;
    const catPill = document.getElementById('header-cart-cat-pill');
    if (catPill) {
      if (state.cart.length > 0 && state.cart[0].kategori) {
        catPill.textContent = '1 CO: ' + getCategoryDisplayName(state.cart[0].kategori);
        catPill.classList.remove('md:hidden');
        catPill.classList.add('md:inline-flex');
      } else {
        catPill.classList.add('md:hidden');
        catPill.classList.remove('md:inline-flex');
      }
    }
    updateCartFabVisibility();
  }

  function updateActiveOrdersBadges() {
    const doneStatuses = ['Selesai', 'Kadaluarsa', 'Dibatalkan'];
    const activeCount = (state.myOrders || []).filter((o) => !doneStatuses.includes(String(o.status_order || ''))).length;
    ['mobile-active-orders-badge', 'desktop-active-orders-badge'].forEach((id) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.textContent = activeCount;
      if (activeCount > 0) el.classList.remove('hidden');
      else el.classList.add('hidden');
    });
  }

  function syncNavHighlight() {
    const modalRoot = document.getElementById('store-modal-root');
    const accountModalOpen = Boolean(modalRoot && !modalRoot.classList.contains('hidden') && (modalRoot.querySelector('#acct-nama') || modalRoot.querySelector('#mitra-portal-modal')));
    document.querySelectorAll('[data-nav-btn]').forEach((btn) => {
      const target = btn.getAttribute('data-nav-btn');
      const isAct = accountModalOpen
        ? target === 'account'
        : (target === state.view || (target === 'catalog' && state.view === 'detail'));
      btn.classList.toggle('text-slate-500', !isAct);
      btn.style.color = isAct ? 'var(--store-primary)' : '';
      const ind = btn.querySelector('[data-nav-ind]');
      if (ind) {
        ind.classList.toggle('opacity-100', isAct);
        ind.classList.toggle('opacity-0', !isAct);
      }
    });
  }

  function ensureRootScrollUnlocked() {
    const modalRoot = document.getElementById('store-modal-root');
    const modalOpen = Boolean(modalRoot && !modalRoot.classList.contains('hidden'));
    if (!modalOpen && !state.notifState.drawerOpen) {
      document.body.style.overflow = '';
      document.documentElement.style.overflow = '';
    }
  }

  function getInitials(name) {
    const parts = String(name || 'I10').trim().split(/\s+/).filter(Boolean);
    if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
    return String(parts[0] || 'I10').slice(0, 2).toUpperCase();
  }

  function buildFallbackThumbHtml(iconCls, prodName) {
    return `<div class="w-full h-full i10-grad flex flex-col items-center justify-center gap-1 select-none p-2" style="color:var(--store-accent)">` +
      `<i class="fas ${esc(iconCls || 'fa-store')} text-2xl sm:text-3xl opacity-95 drop-shadow"></i>` +
      `<span class="px-2 py-0.5 rounded-md bg-black/25 border i10-gold-border text-[10px] font-black tracking-wider">${esc(getInitials(prodName))}</span>` +
    `</div>`;
  }

  function onImgErr(imgEl) {
    if (!imgEl || !imgEl.parentElement) return;
    const iconCls = (imgEl.dataset && imgEl.dataset.fbIcon) || 'fa-store';
    const prodName = (imgEl.dataset && imgEl.dataset.fbName) || 'I10';
    imgEl.parentElement.innerHTML = buildFallbackThumbHtml(iconCls, prodName);
  }

  function isDummyPreviewAllowed() {
    const flow = safeJson(state.config.STORE_FLOW_CONFIG, null);
    if (flow && flow.show_dummy_preview === false) return false;
    return true;
  }

  function getEffectiveProducts() {
    const live = Array.isArray(state.products) ? state.products : [];
    if (!isDummyPreviewAllowed() || state.hideDummyLocal) return live;
    const liveIds = new Set(live.map((p) => p.product_id));
    const dummies = DUMMY_PREVIEW_CATALOG.filter((d) => !liveIds.has(d.product_id));
    return live.concat(dummies);
  }

  function isDummyOrderId(orderId) {
    return String(orderId || '').trim().toUpperCase().startsWith('PRV-');
  }

  function getEffectiveQrisPayload(orderObj) {
    const master = String(state.config.MASTER_QRIS_PAYLOAD || '').trim();
    if (master && master.startsWith('000201')) return master;
    if (orderObj && (orderObj.is_dummy || isDummyOrderId(orderObj.order_id))) return SAMPLE_PREVIEW_QRIS;
    return '';
  }

  function simulateDummyOrderPaid(orderId) {
    const cleanId = String(orderId || '').trim();
    const idx = state.myOrders.findIndex((o) => o.order_id === cleanId);
    if (idx === -1) return;
    state.myOrders[idx].status_order = 'Selesai';
    lsSet(LS.ORDERS, state.myOrders);
    updateActiveOrdersBadges();
    if (state.trackedOrderData && state.trackedOrderData.order_id === cleanId) {
      state.trackedOrderData.status_order = 'Selesai';
    }
    closeModal();
    state.view = 'track';
    state.trackedOrderId = cleanId;
    state.trackedOrderData = Object.assign({}, state.myOrders[idx]);
    renderMain();
    showToast('Simulasi Bayar Lunas berhasil! Status pesanan menjadi Selesai — tombol Beri Ulasan aktif.', 'success');
  }

  function openVariantSheet(productId) {
    const prod = getEffectiveProducts().find((p) => p.product_id === productId);
    if (!prod) return;
    const variants = prod.variants || [];
    const defaultSku = state.selectedVariantByProd[productId] || (variants[0] && variants[0].sku_id) || '';
    state.variantSheet = { productId, skuId: defaultSku, qty: 1 };
    renderVariantSheet();
    const root = document.getElementById('store-modal-root');
    if (root) root.classList.remove('hidden');
    renderFloatingFoodBar();
  }

  function renderVariantSheet() {
    const root = document.getElementById('store-modal-root');
    if (!root) return;
    const prod = getEffectiveProducts().find((p) => p.product_id === state.variantSheet.productId);
    if (!prod) return;
    const variants = prod.variants || [];
    const curVar = variants.find((v) => v.sku_id === state.variantSheet.skuId) || variants[0] || {};
    const liveStok = getLiveStock(curVar.sku_id, curVar.stok_tersedia);
    const catMeta = CATEGORIES_META.find((m) => m.key === prod.canonical_category) || CATEGORIES_META[2];
    const thumbUrl = curVar.foto_varian_url || prod.foto_url || '';

    root.innerHTML = `
      <div class="w-full max-w-md bg-white rounded-t-3xl sm:rounded-3xl shadow-2xl overflow-hidden max-h-[88vh] flex flex-col">
        <div class="p-4 border-b border-gray-100 flex items-start gap-3">
          <div class="w-20 h-20 rounded-xl overflow-hidden shrink-0 border border-gray-200 bg-gray-100">
            ${thumbUrl
              ? `<img src="${esc(thumbUrl)}" alt="${esc(prod.nama_produk)}" data-fb-icon="${esc(catMeta.icon)}" data-fb-name="${esc(prod.nama_produk)}" onerror="window.I10Store.onImgErr(this)" class="w-full h-full object-cover" />`
              : buildFallbackThumbHtml(catMeta.icon, prod.nama_produk)}
          </div>
          <div class="min-w-0 flex-1">
            <span class="inline-block px-2 py-0.5 rounded-md bg-[#000080]/10 text-[#000080] text-[10px] font-extrabold">${esc(getCategoryDisplayName(prod.canonical_category))}</span>
            <h3 class="text-sm font-extrabold text-slate-900 line-clamp-2 mt-0.5">${esc(prod.nama_produk)}</h3>
            <div class="text-base font-black text-[#D97706] mt-1">${esc(rp(curVar.harga_jual || prod.harga_mulai))}</div>
            <div class="text-[11px] font-bold ${liveStok > 0 ? 'text-emerald-700' : 'text-rose-600'}">Stok Live: ${liveStok} &bull; Berat: ${Number(curVar.berat_gram || prod.berat_gram_default || 0)} gr</div>
          </div>
          <button type="button" onclick="window.I10Store.closeModal()" class="w-8 h-8 rounded-xl bg-gray-100 hover:bg-gray-200 text-slate-600 flex items-center justify-center cursor-pointer shrink-0"><i class="fas fa-times"></i></button>
        </div>

        <div class="p-4 overflow-y-auto space-y-4">
          <div class="space-y-2">
            <div class="text-xs font-extrabold text-[#000080]">Pilih Varian (Ukuran / Warna)</div>
            <div class="flex flex-wrap gap-2">
              ${variants.map((v) => {
                const vs = getLiveStock(v.sku_id, v.stok_tersedia);
                const act = v.sku_id === curVar.sku_id;
                return `<button type="button" ${vs <= 0 ? 'disabled' : ''} onclick="window.I10Store.selectSheetVariant('${esc(v.sku_id)}')" class="px-3 py-2 rounded-xl text-xs font-extrabold border transition-all cursor-pointer ${act ? 'bg-[#800000] text-[#FFD700] border-[#800000] shadow-xs' : 'bg-white text-slate-700 border-gray-200 hover:border-[#800000]'} ${vs <= 0 ? 'opacity-40 line-through cursor-not-allowed' : ''}">
                  ${esc(v.nama_varian)} <span class="text-[10px] opacity-80">(${vs})</span>
                </button>`;
              }).join('')}
            </div>
          </div>

          <div class="flex items-center justify-between pt-2 border-t border-gray-100">
            <span class="text-xs font-extrabold text-slate-700">Jumlah Beli</span>
            <div class="flex items-center gap-2">
              <button type="button" onclick="window.I10Store.stepSheetQty(-1)" class="w-8 h-8 rounded-xl bg-gray-100 hover:bg-gray-200 font-black cursor-pointer">-</button>
              <span class="w-8 text-center text-sm font-black">${state.variantSheet.qty}</span>
              <button type="button" onclick="window.I10Store.stepSheetQty(1)" class="w-8 h-8 rounded-xl i10-bg-primary text-[#FFD700] font-black cursor-pointer">+</button>
            </div>
          </div>

          <button type="button" ${liveStok <= 0 ? 'disabled' : ''} onclick="window.I10Store.confirmVariantAdd()" class="w-full py-3 rounded-xl i10-bg-primary hover:opacity-95 text-[#FFD700] text-xs sm:text-sm font-black border border-[#FFD700] shadow cursor-pointer disabled:bg-gray-200 disabled:text-gray-400 disabled:border-gray-200">
            <i class="fas fa-cart-plus mr-1.5"></i>${liveStok > 0 ? `+ Masukkan Keranjang (${esc(rp((Number(curVar.harga_jual) || 0) * state.variantSheet.qty))})` : 'Varian Habis'}
          </button>
        </div>
      </div>`;
  }

  function confirmVariantAdd() {
    const { productId, skuId, qty } = state.variantSheet;
    if (!productId || !skuId) return;
    state.selectedVariantByProd[productId] = skuId;
    for (let i = 0; i < Math.max(1, qty); i++) {
      const before = state.cart.reduce((a, b) => a + b.qty, 0);
      addToCart(productId);
      const after = state.cart.reduce((a, b) => a + b.qty, 0);
      if (after === before) break; // blocked by 1 CO rule or max stock
    }
    closeModal();
  }

  /* ==================== DETAIL PRODUK, ULASAN & REKOMENDASI ==================== */

  function openProductDetail(productId, opts) {
    const prod = getEffectiveProducts().find((p) => p.product_id === productId);
    if (!prod) {
      showToast('Produk tidak ditemukan di katalog aktif.', 'warning');
      return;
    }
    const o = opts || {};
    const variants = prod.variants || [];
    const defaultSku = state.selectedVariantByProd[productId] || (variants[0] && variants[0].sku_id) || '';
    state.view = 'detail';
    state.detail = {
      productId: prod.product_id,
      skuId: defaultSku,
      qty: 1,
      note: '',
      descExpanded: false,
      reviewOrderOrWa: o.orderId || state.profile.wa || '',
      reviewName: state.profile.nama || '',
      reviewRating: 5,
      reviewComment: '',
      reviewSubmitting: false
    };
    renderMain();

    // Reset scrollTop = 0 saat berpindah produk; atau scroll ke bagian ulasan bila dari tombol Beri Ulasan
    const scrollContainer = document.scrollingElement || document.documentElement;
    if (scrollContainer) scrollContainer.scrollTop = 0;
    document.body.scrollTop = 0;
    if (typeof global.scrollTo === 'function') global.scrollTo(0, 0);

    if (o.focusReview) {
      setTimeout(() => {
        const revEl = document.getElementById('detail-reviews-section');
        if (revEl && typeof revEl.scrollIntoView === 'function') {
          revEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      }, 60);
    }
  }

  function openReviewFromOrder(productId, orderId) {
    const pid = String(productId || '').trim();
    const oid = String(orderId || '').trim();
    if (!pid) {
      showToast('Produk tidak ditemukan pada rincian pesanan.', 'warning');
      return;
    }
    openProductDetail(pid, { orderId: oid, focusReview: true });
  }

  function addDetailToCart() {
    const { productId, skuId, qty, note } = state.detail;
    if (!productId) return false;
    if (skuId) state.selectedVariantByProd[productId] = skuId;
    if (note && note.trim()) {
      state.checkout.catatan = state.checkout.catatan
        ? (state.checkout.catatan.indexOf(note.trim()) === -1 ? state.checkout.catatan + ' | ' + note.trim() : state.checkout.catatan)
        : note.trim();
    }
    const count = Math.max(1, Number(qty) || 1);
    const totalBefore = state.cart.reduce((a, b) => a + b.qty, 0);
    for (let i = 0; i < count; i++) {
      const before = state.cart.reduce((a, b) => a + b.qty, 0);
      addToCart(productId);
      const after = state.cart.reduce((a, b) => a + b.qty, 0);
      if (after === before) break;
    }
    return state.cart.reduce((a, b) => a + b.qty, 0) > totalBefore;
  }

  function isCustomerAuthActive() {
    return String(state.config.REQUIRE_CUSTOMER_AUTH || 'true').trim().toLowerCase() !== 'false';
  }

  function checkoutFromDetail() {
    const added = addDetailToCart();
    if (!added) return; // diblokir aturan 1 CO = 1 Kategori atau stok habis
    state.view = 'catalog';
    renderMain();
    if (!getCustomerSession() && isCustomerAuthActive()) {
      state.pendingCheckoutAfterAuth = true;
      openAuthModal('login');
      showToast('Silakan Log In atau Daftar untuk melanjutkan Checkout.', 'info');
      return;
    }
    openCartModal();
  }

  /* ==================== SESI TERPUSAT, SHOPEE SPLIT-SCREEN AUTH & AKUN ==================== */

  function getCustomerSession() {
    try {
      const fromLs = localStorage.getItem(LS.CUSTOMER);
      if (fromLs) {
        const parsed = JSON.parse(fromLs);
        if (parsed && parsed.id_pelanggan) return parsed;
      }
      const fromSs = sessionStorage.getItem(LS.CUSTOMER);
      if (fromSs) {
        const parsed = JSON.parse(fromSs);
        if (parsed && parsed.id_pelanggan) return parsed;
      }
    } catch (e) {}
    return null;
  }

  function setCustomerSession(profile, keepLoggedIn) {
    if (!profile || !profile.id_pelanggan) return;
    const persist = keepLoggedIn !== undefined
      ? Boolean(keepLoggedIn)
      : Boolean(localStorage.getItem(LS.CUSTOMER) || !sessionStorage.getItem(LS.CUSTOMER));
    try {
      localStorage.removeItem(LS.CUSTOMER);
      sessionStorage.removeItem(LS.CUSTOMER);
      if (persist) localStorage.setItem(LS.CUSTOMER, JSON.stringify(profile));
      else sessionStorage.setItem(LS.CUSTOMER, JSON.stringify(profile));
    } catch (e) {}
    state.customer = profile;
    syncProfileFromCustomer(profile);
    updateHeaderAuthSlot();
    syncCustomerNotifications();
    fetchMyMitraSilent();
  }

  function clearCustomerSession() {
    try {
      localStorage.removeItem(LS.CUSTOMER);
      sessionStorage.removeItem(LS.CUSTOMER);
    } catch (e) {}
    if (global.firebase && typeof firebase.auth === 'function') {
      try { firebase.auth().signOut().catch(() => {}); } catch (e) {}
    }
    state.customer = null;
    state.myMitra = null;
    if (state.mitraLiveRef) { try { state.mitraLiveRef.off(); } catch (e) {} state.mitraLiveRef = null; }
    UsahaNotificationManager.detachAll();
    updateHeaderAuthSlot();
  }

  function mapGoogleAuthError(err) {
    const code = String((err && err.code) || '');
    if (code === 'auth/disallowed-useragent') {
      return 'Browser dalam aplikasi (WhatsApp/IG) memblokir login Google. Silakan buka halaman ini di Chrome / Safari atau gunakan "Masuk via OTP Email".';
    }
    if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
      return '';
    }
    if (code === 'auth/network-request-failed') {
      return 'Koneksi internet bermasalah. Coba lagi beberapa saat.';
    }
    return (err && err.message) || 'Login Google gagal diproses.';
  }

  async function completeGoogleUserSignIn(fbUser) {
    if (!fbUser) return;
    state.authModal.submitting = true;
    state.authModal.error = '';
    if (!document.getElementById('store-modal-root').classList.contains('hidden')) {
      renderAuthModal();
    }
    try {
      const idToken = await fbUser.getIdToken();
      const res = await apiPost({ action: 'loginWithGoogleStore', id_token: idToken });
      state.authModal.submitting = false;
      finishAuthSuccess(res.customer);
    } catch (e) {
      state.authModal.submitting = false;
      const msg = e.message || 'Gagal memverifikasi akun Google ke server.';
      state.authModal.error = msg;
      showToast(msg, 'error');
      if (!document.getElementById('store-modal-root').classList.contains('hidden')) {
        renderAuthModal();
      }
    }
  }

  async function loginWithGoogle() {
    if (!global.firebase || typeof firebase.auth !== 'function') {
      showToast('SDK Firebase Auth belum dimuat. Muat ulang halaman atau gunakan OTP Email.', 'error');
      return;
    }
    const provider = new firebase.auth.GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    state.authModal.submitting = true;
    state.authModal.error = '';
    renderAuthModal();
    try {
      const cred = await firebase.auth().signInWithPopup(provider);
      await completeGoogleUserSignIn(cred.user);
    } catch (err) {
      const code = String((err && err.code) || '');
      if (code === 'auth/popup-blocked') {
        try {
          const meta = JSON.stringify({
            keepLoggedIn: Boolean(state.authModal.keepLoggedIn),
            pendingCheckout: Boolean(state.pendingCheckoutAfterAuth)
          });
          sessionStorage.setItem(LS.GOOGLE_PENDING, meta);
          localStorage.setItem(LS.GOOGLE_PENDING, meta);
        } catch (e) {}
        showToast('Popup diblokir browser — mengalihkan ke halaman login Google...', 'info');
        firebase.auth().signInWithRedirect(provider);
        return;
      }
      state.authModal.submitting = false;
      const friendly = mapGoogleAuthError(err);
      if (friendly) {
        state.authModal.error = friendly;
        showToast(friendly, code === 'auth/disallowed-useragent' ? 'warning' : 'error');
      }
      renderAuthModal();
    }
  }

  function renderGoogleButtonHtml() {
    return `<button type="button" ${state.authModal.submitting ? 'disabled' : ''} onclick="window.I10Store.loginWithGoogle()" class="w-full bg-white hover:bg-gray-50 border border-gray-300 rounded-md py-2.5 px-4 flex items-center justify-center gap-2.5 transition text-xs font-extrabold text-slate-700 shadow-2xs cursor-pointer disabled:opacity-50">
      <svg class="w-4 h-4 shrink-0" viewBox="0 0 48 48" aria-hidden="true">
        <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/>
        <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/>
        <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/>
        <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/>
      </svg>
      <span>Google</span>
    </button>`;
  }

  global.getCustomerSession = getCustomerSession;
  global.setCustomerSession = setCustomerSession;
  global.clearCustomerSession = clearCustomerSession;

  function isEmailOtpRequired() {
    const flow = safeJson(state.config.STORE_FLOW_CONFIG, null);
    return !(flow && flow.require_email_otp === false);
  }

  function validateRegPhoneFormat(val) {
    const cleaned = String(val || '').replace(/[\s\-()]/g, '');
    if (!cleaned) return '';
    if (!/^\d+$/.test(cleaned)) return 'Nomor telepon hanya boleh berisi angka.';
    const digits = cleaned.startsWith('0') ? cleaned.slice(1) : cleaned;
    if (digits.length < 8 || digits.length > 14) return 'Nomor telepon tidak valid (8–14 digit tanpa kode negara).';
    return '';
  }

  function clearAuthOtpTimer() {
    if (state.authModal.otpTimer) {
      clearInterval(state.authModal.otpTimer);
      state.authModal.otpTimer = null;
    }
  }

  function startAuthOtpTimer(ttlSeconds) {
    clearAuthOtpTimer();
    state.authModal.otpRemaining = Math.max(1, Math.floor(Number(ttlSeconds) || 30));
    state.authModal.otpTimer = setInterval(() => {
      state.authModal.otpRemaining = Math.max(0, state.authModal.otpRemaining - 1);
      const tEl = document.getElementById('auth-otp-timer-badge');
      if (tEl) {
        tEl.textContent = state.authModal.otpRemaining > 0
          ? (`Berlaku ${state.authModal.otpRemaining} detik`)
          : 'Kode kedaluwarsa';
      }
      if (state.authModal.otpRemaining <= 0) {
        clearAuthOtpTimer();
        renderAuthModal();
      }
    }, 1000);
  }

  function syncProfileFromCustomer(cust) {
    if (!cust) return;
    state.profile.nama = cust.nama || state.profile.nama;
    if (cust.no_telp_full) state.profile.wa = cust.no_telp_full;
    if (cust.email) state.profile.email = cust.email;
    lsSet(LS.PROFILE, state.profile);
  }

  function updateHeaderAuthSlot() {
    const slot = document.getElementById('header-auth-slot');
    const mobBtn = document.getElementById('mobile-nav-account-btn');
    const c = state.customer || getCustomerSession();
    state.customer = c;
    const hasActiveMitra = Boolean(state.myMitra && String(state.myMitra.status_approval || '').toUpperCase() === 'AKTIF');

    if (!c || !c.id_pelanggan) {
      if (slot) {
        slot.innerHTML = `<button type="button" onclick="window.I10Store.openAuthModal('login')" class="px-3 py-2 rounded-xl border-2 i10-gold-border bg-white/10 hover:bg-white/20 text-xs font-extrabold shadow inline-flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap" style="color:var(--store-accent)">
          ${svgIcon('user', 'w-4 h-4 shrink-0')}<span>Daftar / Login</span>
        </button>`;
      }
      if (mobBtn) {
        mobBtn.innerHTML = `<span data-nav-ind="account" class="absolute top-0 inset-x-4 h-0.5 rounded-full transition-opacity duration-200 opacity-0" style="background-color:var(--store-primary)"></span>${svgIcon('user', 'w-5 h-5 shrink-0')}<span>Akun</span>`;
      }
      return;
    }
    const shortName = String(c.nama || 'Akun').trim().split(/\s+/)[0].slice(0, 12);
    const avatarHtml = c.foto_url
      ? `<img src="${escapeHtml(c.foto_url)}" alt="${escapeHtml(c.nama)}" onerror="this.outerHTML='<span class=\\'w-6 h-6 rounded-full i10-grad border i10-gold-border flex items-center justify-center text-[10px] font-black\\' style=\\'color:var(--store-accent)\\'>${escapeHtml(getInitials(c.nama))}</span>'" class="w-6 h-6 rounded-full object-cover border i10-gold-border shrink-0" />`
      : `<span class="w-6 h-6 rounded-full i10-grad border i10-gold-border flex items-center justify-center text-[10px] font-black shrink-0" style="color:var(--store-accent)">${escapeHtml(getInitials(c.nama))}</span>`;
    if (slot) {
      slot.innerHTML = `<button type="button" onclick="window.I10Store.openAccountSettingsModal()" class="pl-1.5 pr-2.5 py-1.5 rounded-full bg-white/15 hover:bg-white/25 border i10-gold-border text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap" style="color:var(--store-primary-text)">
        ${avatarHtml}
        <span class="max-w-[90px] truncate">${escapeHtml(shortName)}</span>
        <span class="text-[10px] opacity-90">&#9662;</span>
      </button>`;
    }
    if (mobBtn) {
      mobBtn.innerHTML = `
        <span data-nav-ind="account" class="absolute top-0 inset-x-4 h-0.5 rounded-full transition-opacity duration-200 opacity-0" style="background-color:var(--store-primary)"></span>
        <span class="relative inline-flex">
          ${avatarHtml}
          ${hasActiveMitra ? '<span class="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-emerald-500 ring-2 ring-white" title="Kedai Mitra Aktif"></span>' : ''}
        </span>
        <span class="max-w-[64px] truncate">${escapeHtml(shortName)}</span>`;
    }
  }

  function compressAvatar256(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('Gagal membaca file foto.'));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error('File bukan gambar yang valid.'));
        img.onload = () => {
          const size = 256;
          const cv = document.createElement('canvas');
          cv.width = size;
          cv.height = size;
          const ctx = cv.getContext('2d');
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, size, size);
          const minSide = Math.min(img.width, img.height);
          const sx = (img.width - minSide) / 2;
          const sy = (img.height - minSide) / 2;
          ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, size, size);

          let quality = 0.82;
          let dataUrl = cv.toDataURL('image/jpeg', quality);
          let bytes = Math.round((dataUrl.length * 3) / 4);
          while (bytes > 70 * 1024 && quality > 0.32) {
            quality -= 0.08;
            dataUrl = cv.toDataURL('image/jpeg', quality);
            bytes = Math.round((dataUrl.length * 3) / 4);
          }
          resolve({ dataUrl, sizeKb: Math.round(bytes / 1024) });
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  function openAuthModal(tab) {
    clearAuthOtpTimer();
    const t = ['login', 'register', 'login_otp', 'reset'].includes(tab) ? tab : 'login';
    state.authModal = {
      tab: t,
      keepLoggedIn: true,
      showPwd: false,
      submitting: false,
      error: '',
      regStep: 1,
      regNama: '',
      regEmail: '',
      regCc: '+62',
      regPhone: '',
      regPhoneErr: '',
      otpSent: false,
      otpEmail: '',
      otpDigits: ['', '', '', '', '', ''],
      otpRemaining: 0,
      otpTimer: null
    };
    renderAuthModal();
    const root = document.getElementById('store-modal-root');
    if (root) root.classList.remove('hidden');
    renderFloatingFoodBar();
  }

  function renderAuthOtpBoxesHtml() {
    const am = state.authModal;
    return `
      <div class="space-y-2">
        <div class="flex items-center justify-between gap-2">
          <span class="text-[11px] font-extrabold text-slate-700">Kode OTP 6 Digit</span>
          <span id="auth-otp-timer-badge" class="px-2 py-0.5 rounded-full text-[10px] font-black ${am.otpRemaining > 0 ? 'bg-amber-100 text-amber-900' : 'bg-rose-100 text-rose-700'}">
            ${am.otpRemaining > 0 ? (`Berlaku ${am.otpRemaining} detik`) : 'Kode kedaluwarsa'}
          </span>
        </div>
        <div class="grid grid-cols-6 gap-1.5">
          ${[0, 1, 2, 3, 4, 5].map((i) => `<input type="text" id="auth-otp-${i}" inputmode="numeric" maxlength="1" value="${escapeHtml(am.otpDigits[i] || '')}" oninput="window.I10Store.onAuthOtpInput(${i}, this)" onkeydown="window.I10Store.onAuthOtpKey(${i}, event)" onpaste="window.I10Store.onAuthOtpPaste(event)" class="h-11 text-center rounded-lg bg-slate-50 border-2 border-slate-300 text-base font-mono font-black text-slate-900 focus:outline-none focus:border-[#800000]" />`).join('')}
        </div>
        ${am.otpRemaining <= 0 ? `
          <button type="button" onclick="window.I10Store.resendCurrentAuthOtp()" class="text-[11px] font-extrabold hover:underline cursor-pointer" style="color:var(--store-primary)">
            <i class="fas fa-rotate-right mr-1"></i>Kirim Ulang Kode OTP
          </button>
        ` : ''}
      </div>`;
  }

  function renderAuthModal() {
    const root = document.getElementById('store-modal-root');
    if (!root) return;
    const am = state.authModal;
    const otpReq = isEmailOtpRequired();
    const allowGuestSkip = state.pendingCheckoutAfterAuth && String(state.config.REQUIRE_CUSTOMER_AUTH || '').trim().toLowerCase() !== 'true';
    const tagline = state.config.ANNOUNCEMENT_BANNER || 'Belanja Berkah, Amanah & Real-Time di Ekosistem Usaha MQ12';
    const pwdType = am.showPwd ? 'text' : 'password';

    let cardHtml = '';

    if (am.tab === 'login') {
      cardHtml = `
        <div class="flex items-center justify-between gap-2 mb-5">
          <h2 class="text-xl font-black text-slate-900">Log In</h2>
          <span class="px-2.5 py-1 rounded-lg border-2 text-[10px] font-black flex items-center gap-1" style="border-color:var(--store-accent);color:var(--store-primary);background:rgba(255,215,0,0.12)">
            <i class="fas fa-shield-check"></i>Akun Terverifikasi
          </span>
        </div>
        ${am.error ? `<div class="mb-3 p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-xs font-bold text-rose-700">${escapeHtml(am.error)}</div>` : ''}
        <form onsubmit="window.I10Store.submitCustomerLogin(event)" class="space-y-3.5">
          <div>
            <input type="text" id="auth-login-id" required placeholder="No. Telephone atau Email" class="w-full px-3.5 py-3 rounded-lg bg-white border border-slate-300 text-xs font-semibold text-slate-900 focus:outline-none focus:ring-2" />
          </div>
          <div class="space-y-1">
            <div class="relative">
              <input type="${pwdType}" id="auth-login-pin" required inputmode="numeric" maxlength="6" pattern="\\d{6}" placeholder="Password / PIN (6 Digit)" class="w-full pl-3.5 pr-10 py-3 rounded-lg bg-white border border-slate-300 text-xs font-mono font-bold text-slate-900 focus:outline-none focus:ring-2" />
              <button type="button" onclick="window.I10Store.toggleAuthPwd()" class="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer" aria-label="Tampilkan Password">
                <i class="fas ${am.showPwd ? 'fa-eye-slash' : 'fa-eye'}"></i>
              </button>
            </div>
            <div class="flex items-center justify-between pt-0.5">
              <label class="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-600 cursor-pointer">
                <input type="checkbox" ${am.keepLoggedIn ? 'checked' : ''} onchange="window.I10Store.setAuthKeepLoggedIn(this.checked)" class="w-3.5 h-3.5 accent-[#800000]" />
                <span>Tetap Login</span>
              </label>
              <button type="button" onclick="window.I10Store.switchAuthTab('reset')" class="text-[11px] font-bold hover:underline cursor-pointer" style="color:var(--store-secondary)">Lupa Password?</button>
            </div>
          </div>
          <button type="submit" ${am.submitting ? 'disabled' : ''} class="w-full py-3 rounded-lg store-btn-primary text-xs font-black tracking-wide shadow hover:opacity-95 cursor-pointer disabled:opacity-50">
            ${am.submitting ? '<i class="fas fa-spinner fa-spin mr-1"></i>MEMVERIFIKASI...' : 'LOG IN'}
          </button>
        </form>

        <div class="flex items-center gap-3 my-4">
          <div class="flex-1 h-px bg-slate-200"></div>
          <span class="text-[10px] font-extrabold text-slate-400 uppercase">ATAU</span>
          <div class="flex-1 h-px bg-slate-200"></div>
        </div>

        <div class="space-y-2.5">
          ${renderGoogleButtonHtml()}
          <div class="grid grid-cols-2 gap-2.5">
            <button type="button" onclick="window.I10Store.switchAuthTab('login_otp')" class="py-2.5 px-2 rounded-lg border border-slate-300 hover:bg-slate-50 text-[11px] font-extrabold text-slate-700 flex items-center justify-center gap-1.5 cursor-pointer">
              <i class="fas fa-envelope-open-text" style="color:var(--store-primary)"></i><span>Masuk via OTP Email</span>
            </button>
            <button type="button" onclick="window.I10Store.openTrackFromAuth()" class="py-2.5 px-2 rounded-lg border border-slate-300 hover:bg-slate-50 text-[11px] font-extrabold text-slate-700 flex items-center justify-center gap-1.5 cursor-pointer">
              <i class="fas fa-box" style="color:var(--store-secondary)"></i><span>Lacak Pesanan</span>
            </button>
          </div>
        </div>

        <div class="mt-5 text-center text-xs text-slate-500">
          Baru di I10-Store? <button type="button" onclick="window.I10Store.switchAuthTab('register')" class="font-black hover:underline cursor-pointer" style="color:var(--store-primary)">Daftar</button>
        </div>`;
    } else if (am.tab === 'register') {
      if (am.regStep === 1) {
        cardHtml = `
          <div class="flex items-center justify-between gap-2 mb-5">
            <h2 class="text-xl font-black text-slate-900">Daftar</h2>
            <span class="px-2 py-0.5 rounded-md bg-slate-100 text-[10px] font-extrabold text-slate-600">Langkah 1 / 2</span>
          </div>
          ${am.error ? `<div class="mb-3 p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-xs font-bold text-rose-700">${escapeHtml(am.error)}</div>` : ''}
          <form onsubmit="window.I10Store.submitRegStep1(event)" class="space-y-3">
            <input type="text" id="auth-reg-nama" required value="${escapeHtml(am.regNama)}" oninput="window.I10Store.setRegField('regNama', this.value)" placeholder="Nama" class="w-full px-3.5 py-3 rounded-lg bg-white border border-slate-300 text-xs font-semibold text-slate-900 focus:outline-none focus:ring-2" />
            <input type="email" id="auth-reg-email" required value="${escapeHtml(am.regEmail)}" oninput="window.I10Store.setRegField('regEmail', this.value)" placeholder="Email / Gmail" class="w-full px-3.5 py-3 rounded-lg bg-white border border-slate-300 text-xs font-semibold text-slate-900 focus:outline-none focus:ring-2" />
            <div class="space-y-1">
              <div class="flex gap-2">
                <select id="auth-reg-cc" onchange="window.I10Store.setRegField('regCc', this.value)" class="w-28 px-2 py-3 rounded-lg bg-white border border-slate-300 text-xs font-black text-slate-900">
                  <option value="+62" ${am.regCc === '+62' ? 'selected' : ''}>&#127470;&#127465; +62</option>
                  <option value="+60" ${am.regCc === '+60' ? 'selected' : ''}>&#127474;&#127486; +60</option>
                  <option value="+65" ${am.regCc === '+65' ? 'selected' : ''}>&#127480;&#127468; +65</option>
                  <option value="+966" ${am.regCc === '+966' ? 'selected' : ''}>&#127480;&#127462; +966</option>
                  <option value="+1" ${am.regCc === '+1' ? 'selected' : ''}>&#127482;&#127480; +1</option>
                </select>
                <input type="tel" id="auth-reg-phone" required value="${escapeHtml(am.regPhone)}" oninput="window.I10Store.onRegPhoneInput(this.value)" placeholder="No. Telephone (812xxxx)" class="flex-1 px-3.5 py-3 rounded-lg bg-white border ${am.regPhoneErr ? 'border-rose-500 ring-1 ring-rose-400' : 'border-slate-300'} text-xs font-semibold text-slate-900 focus:outline-none" />
              </div>
              <div id="auth-reg-phone-err" class="text-[11px] font-bold text-rose-600 ${am.regPhoneErr ? '' : 'hidden'}">${escapeHtml(am.regPhoneErr)}</div>
            </div>
            <label class="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-600 cursor-pointer pt-0.5">
              <input type="checkbox" ${am.keepLoggedIn ? 'checked' : ''} onchange="window.I10Store.setAuthKeepLoggedIn(this.checked)" class="w-3.5 h-3.5 accent-[#800000]" />
              <span>Tetap Login</span>
            </label>
            <button type="submit" id="btn-reg-step1-next" ${am.submitting || am.regPhoneErr ? 'disabled' : ''} class="w-full py-3 rounded-lg store-btn-primary text-xs font-black tracking-wide shadow hover:opacity-95 cursor-pointer disabled:opacity-50">
              ${am.submitting ? '<i class="fas fa-spinner fa-spin mr-1"></i>MEMPROSES...' : 'BERIKUTNYA'}
            </button>
          </form>
          <div class="flex items-center gap-3 my-4">
            <div class="flex-1 h-px bg-slate-200"></div>
            <span class="text-[10px] font-extrabold text-slate-400 uppercase">ATAU</span>
            <div class="flex-1 h-px bg-slate-200"></div>
          </div>
          ${renderGoogleButtonHtml()}
          <div class="mt-5 text-center text-xs text-slate-500">
            Punya akun? <button type="button" onclick="window.I10Store.switchAuthTab('login')" class="font-black hover:underline cursor-pointer" style="color:var(--store-primary)">Log In</button>
          </div>`;
      } else {
        cardHtml = `
          <div class="flex items-center justify-between gap-2 mb-4">
            <button type="button" onclick="window.I10Store.backToRegStep1()" class="text-xs font-extrabold text-slate-600 hover:text-slate-900 cursor-pointer">&larr; Ubah Data</button>
            <span class="px-2 py-0.5 rounded-md bg-slate-100 text-[10px] font-extrabold text-slate-600">Langkah 2 / 2</span>
          </div>
          <h2 class="text-lg font-black text-slate-900 mb-1">${otpReq ? 'Verifikasi Email & Buat PIN' : 'Buat Password / PIN'}</h2>
          <p class="text-[11px] text-slate-500 mb-4">${otpReq ? (`Masukkan 6 digit OTP yang dikirim ke <strong>${escapeHtml(am.regEmail)}</strong> lalu buat PIN 6 digit Anda.`) : (`Buat PIN 6 digit untuk mengamankan akun <strong>${escapeHtml(am.regEmail)}</strong>.`)}</p>
          ${am.error ? `<div class="mb-3 p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-xs font-bold text-rose-700">${escapeHtml(am.error)}</div>` : ''}
          <form onsubmit="window.I10Store.submitRegStep2(event)" class="space-y-3.5">
            ${otpReq ? renderAuthOtpBoxesHtml() : ''}
            <div class="space-y-1">
              <label class="block text-[11px] font-extrabold text-slate-700">Buat Password / PIN (6 Digit)</label>
              <div class="relative">
                <input type="${pwdType}" id="auth-reg-pin" required inputmode="numeric" maxlength="6" pattern="\\d{6}" placeholder="6 digit angka" class="w-full pl-3.5 pr-10 py-3 rounded-lg bg-white border border-slate-300 text-xs font-mono font-bold text-slate-900 focus:outline-none focus:ring-2" />
                <button type="button" onclick="window.I10Store.toggleAuthPwd()" class="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer">
                  <i class="fas ${am.showPwd ? 'fa-eye-slash' : 'fa-eye'}"></i>
                </button>
              </div>
            </div>
            <button type="submit" ${am.submitting || (otpReq && am.otpRemaining <= 0) ? 'disabled' : ''} class="w-full py-3 rounded-lg store-btn-primary text-xs font-black tracking-wide shadow hover:opacity-95 cursor-pointer disabled:opacity-50">
              ${am.submitting ? '<i class="fas fa-spinner fa-spin mr-1"></i>MENYIMPAN AKUN...' : 'SELESAIKAN PENDAFTARAN'}
            </button>
          </form>`;
      }
    } else if (am.tab === 'login_otp') {
      cardHtml = `
        <div class="flex items-center justify-between gap-2 mb-4">
          <h2 class="text-lg font-black text-slate-900">Masuk via OTP Email</h2>
          <button type="button" onclick="window.I10Store.switchAuthTab('login')" class="text-xs font-bold text-slate-500 hover:text-slate-900 cursor-pointer">&larr; Log In</button>
        </div>
        ${am.error ? `<div class="mb-3 p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-xs font-bold text-rose-700">${escapeHtml(am.error)}</div>` : ''}
        ${!am.otpSent ? `
          <form onsubmit="window.I10Store.submitSendAuthOtp(event, 'LOGIN_OTP')" class="space-y-3.5">
            <p class="text-xs text-slate-500">Masukkan email terdaftar untuk menerima kode OTP 6 digit (berlaku 30 detik).</p>
            <input type="email" id="auth-otp-email" required value="${escapeHtml(am.otpEmail)}" placeholder="Email Terdaftar" class="w-full px-3.5 py-3 rounded-lg bg-white border border-slate-300 text-xs font-semibold text-slate-900" />
            <label class="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-600 cursor-pointer">
              <input type="checkbox" ${am.keepLoggedIn ? 'checked' : ''} onchange="window.I10Store.setAuthKeepLoggedIn(this.checked)" class="w-3.5 h-3.5 accent-[#800000]" />
              <span>Tetap Login</span>
            </label>
            <button type="submit" ${am.submitting ? 'disabled' : ''} class="w-full py-3 rounded-lg store-btn-primary text-xs font-black shadow cursor-pointer disabled:opacity-50">
              ${am.submitting ? '<i class="fas fa-spinner fa-spin mr-1"></i>MENGIRIM OTP...' : 'KIRIM KODE OTP'}
            </button>
          </form>
        ` : `
          <form onsubmit="window.I10Store.submitVerifyAuthOtp(event, 'LOGIN_OTP')" class="space-y-3.5">
            <p class="text-[11px] text-slate-500">Kode OTP telah dikirim ke <strong>${escapeHtml(am.otpEmail)}</strong>.</p>
            ${renderAuthOtpBoxesHtml()}
            <button type="submit" ${am.submitting || am.otpRemaining <= 0 ? 'disabled' : ''} class="w-full py-3 rounded-lg store-btn-primary text-xs font-black shadow cursor-pointer disabled:opacity-50">
              ${am.submitting ? '<i class="fas fa-spinner fa-spin mr-1"></i>MEMVERIFIKASI...' : 'VERIFIKASI & LOG IN'}
            </button>
          </form>
        `}`;
    } else {
      // reset password via OTP 30 detik
      cardHtml = `
        <div class="flex items-center justify-between gap-2 mb-4">
          <h2 class="text-lg font-black text-slate-900">Reset Password / PIN</h2>
          <button type="button" onclick="window.I10Store.switchAuthTab('login')" class="text-xs font-bold text-slate-500 hover:text-slate-900 cursor-pointer">&larr; Log In</button>
        </div>
        ${am.error ? `<div class="mb-3 p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-xs font-bold text-rose-700">${escapeHtml(am.error)}</div>` : ''}
        ${!am.otpSent ? `
          <form onsubmit="window.I10Store.submitSendAuthOtp(event, 'RESET_PIN')" class="space-y-3.5">
            <p class="text-xs text-slate-500">Kami akan mengirimkan kode OTP 6 digit (berlaku 30 detik) ke email terverifikasi Anda.</p>
            <input type="email" id="auth-otp-email" required value="${escapeHtml(am.otpEmail)}" placeholder="Email Terdaftar" class="w-full px-3.5 py-3 rounded-lg bg-white border border-slate-300 text-xs font-semibold text-slate-900" />
            <button type="submit" ${am.submitting ? 'disabled' : ''} class="w-full py-3 rounded-lg store-btn-primary text-xs font-black shadow cursor-pointer disabled:opacity-50">
              ${am.submitting ? '<i class="fas fa-spinner fa-spin mr-1"></i>MENGIRIM OTP...' : 'KIRIM KODE OTP RESET'}
            </button>
          </form>
        ` : `
          <form onsubmit="window.I10Store.submitVerifyAuthOtp(event, 'RESET_PIN')" class="space-y-3.5">
            <p class="text-[11px] text-slate-500">Kode OTP dikirim ke <strong>${escapeHtml(am.otpEmail)}</strong>.</p>
            ${renderAuthOtpBoxesHtml()}
            <div class="relative">
              <input type="${pwdType}" id="auth-reset-newpin" required inputmode="numeric" maxlength="6" pattern="\\d{6}" placeholder="PIN Baru (6 Digit)" class="w-full pl-3.5 pr-10 py-3 rounded-lg bg-white border border-slate-300 text-xs font-mono font-bold text-slate-900" />
              <button type="button" onclick="window.I10Store.toggleAuthPwd()" class="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer">
                <i class="fas ${am.showPwd ? 'fa-eye-slash' : 'fa-eye'}"></i>
              </button>
            </div>
            <button type="submit" ${am.submitting || am.otpRemaining <= 0 ? 'disabled' : ''} class="w-full py-3 rounded-lg store-btn-primary text-xs font-black shadow cursor-pointer disabled:opacity-50">
              ${am.submitting ? '<i class="fas fa-spinner fa-spin mr-1"></i>MENYIMPAN...' : 'SIMPAN PASSWORD BARU'}
            </button>
          </form>
        `}`;
    }

    root.innerHTML = `
      <div class="fixed inset-0 z-50 flex items-center justify-center p-4 overflow-y-auto" style="background-color:var(--store-primary)">
        <button type="button" onclick="window.I10Store.closeModal()" aria-label="Tutup" class="fixed top-4 right-4 z-50 w-10 h-10 rounded-full bg-white/15 hover:bg-white/25 text-white text-lg font-black flex items-center justify-center cursor-pointer border border-white/25">&#10005;</button>
        <div class="w-full max-w-4xl grid grid-cols-1 lg:grid-cols-12 gap-8 items-center my-auto">
          <!-- SISI KIRI BRANDING (DESKTOP) -->
          <div class="hidden lg:flex lg:col-span-6 flex-col items-center text-center text-white space-y-4 px-6">
            <div class="w-28 h-28 rounded-3xl bg-white/10 border-2 i10-gold-border shadow-2xl flex items-center justify-center">
              <i class="fas fa-bag-shopping text-5xl drop-shadow" style="color:var(--store-accent)"></i>
            </div>
            <div class="text-4xl font-black tracking-tight">I10-Store</div>
            <p class="text-sm text-white/90 max-w-sm leading-relaxed">${escapeHtml(tagline)}</p>
            <div class="flex items-center gap-3 pt-2 text-xs font-bold text-white/80">
              <span><i class="fas fa-shield-halved mr-1" style="color:var(--store-accent)"></i>OTP 30 Detik</span>
              <span>&bull;</span>
              <span><i class="fas fa-qrcode mr-1" style="color:var(--store-accent)"></i>QRIS Dinamis</span>
            </div>
          </div>

          <!-- SISI KANAN KARTU PUTIH BERSIH -->
          <div class="lg:col-span-6 flex flex-col items-center">
            <div class="max-w-md w-full bg-white rounded-xl shadow-2xl p-6 sm:p-8 text-slate-900">
              ${cardHtml}
              ${allowGuestSkip ? `
                <button type="button" onclick="window.I10Store.continueGuestCheckout()" class="mt-4 w-full py-2 rounded-lg bg-slate-100 hover:bg-slate-200 text-[11px] font-extrabold text-slate-600 cursor-pointer">
                  Lanjutkan Checkout Tanpa Login &rarr;
                </button>
              ` : ''}
            </div>
          </div>
        </div>
      </div>`;
  }

  function finishAuthSuccess(customerObj) {
    clearAuthOtpTimer();
    setCustomerSession(customerObj, state.authModal.keepLoggedIn);
    const shouldOpenCheckout = Boolean(state.pendingCheckoutAfterAuth);
    state.pendingCheckoutAfterAuth = false;
    closeModal();
    showToast(`Selamat datang, ${customerObj.nama}!`, 'success');
    if (shouldOpenCheckout) {
      openCartModal();
    }
  }

  async function submitCustomerLogin(ev) {
    if (ev && ev.preventDefault) ev.preventDefault();
    const identifier = String(((document.getElementById('auth-login-id') || {}).value) || '').trim();
    const pin = String(((document.getElementById('auth-login-pin') || {}).value) || '').trim();
    state.authModal.submitting = true; state.authModal.error = ''; renderAuthModal();
    try {
      const res = await apiPost({ action: 'loginCustomer', identifier, pin });
      state.authModal.submitting = false;
      finishAuthSuccess(res.customer);
    } catch (e) {
      state.authModal.submitting = false;
      state.authModal.error = e.message || 'Log In gagal.';
      renderAuthModal();
    }
  }

  async function submitRegStep1(ev) {
    if (ev && ev.preventDefault) ev.preventDefault();
    const g = (id) => String(((document.getElementById(id) || {}).value) || '').trim();
    const nama = g('auth-reg-nama') || state.authModal.regNama;
    const email = g('auth-reg-email') || state.authModal.regEmail;
    const cc = g('auth-reg-cc') || state.authModal.regCc || '+62';
    const phone = g('auth-reg-phone') || state.authModal.regPhone;
    const phoneErr = validateRegPhoneFormat(phone);
    state.authModal.regNama = nama;
    state.authModal.regEmail = email;
    state.authModal.regCc = cc;
    state.authModal.regPhone = phone;
    state.authModal.regPhoneErr = phoneErr;
    if (phoneErr) { renderAuthModal(); return; }

    if (!isEmailOtpRequired()) {
      state.authModal.regStep = 2;
      state.authModal.error = '';
      renderAuthModal();
      return;
    }

    state.authModal.submitting = true; state.authModal.error = ''; renderAuthModal();
    try {
      const res = await apiPost({
        action: 'sendCustomerOtp',
        nama,
        email,
        kode_negara: cc,
        no_telp: phone
      });
      state.authModal.submitting = false;
      state.authModal.regStep = 2;
      state.authModal.otpSent = true;
      state.authModal.otpEmail = email;
      state.authModal.otpDigits = ['', '', '', '', '', ''];
      startAuthOtpTimer(res.ttl_seconds || 30);
      showToast(`Kode OTP 6 digit dikirim ke ${email}.`, 'success');
      renderAuthModal();
      const firstBox = document.getElementById('auth-otp-0');
      if (firstBox) firstBox.focus();
    } catch (e) {
      state.authModal.submitting = false;
      state.authModal.error = e.message || 'Gagal mengirim OTP pendaftaran.';
      renderAuthModal();
    }
  }

  async function submitRegStep2(ev) {
    if (ev && ev.preventDefault) ev.preventDefault();
    const pin = String(((document.getElementById('auth-reg-pin') || {}).value) || '').trim();
    if (!/^\d{6}$/.test(pin)) { state.authModal.error = 'Password / PIN wajib 6 digit angka.'; renderAuthModal(); return; }

    const am = state.authModal;
    state.authModal.submitting = true; state.authModal.error = ''; renderAuthModal();
    try {
      let res = null;
      if (isEmailOtpRequired()) {
        const otpCode = am.otpDigits.join('');
        if (!/^\d{6}$/.test(otpCode)) {
          state.authModal.submitting = false;
          state.authModal.error = 'Lengkapi 6 kotak digit kode OTP terlebih dahulu.';
          renderAuthModal();
          return;
        }
        res = await apiPost({
          action: 'verifyAndRegisterCustomer',
          email: am.regEmail,
          otp_code: otpCode,
          pin
        });
      } else {
        res = await apiPost({
          action: 'registerCustomerDirect',
          nama: am.regNama,
          email: am.regEmail,
          kode_negara: am.regCc || '+62',
          no_telp: am.regPhone,
          pin
        });
      }
      state.authModal.submitting = false;
      finishAuthSuccess(res.customer);
    } catch (e) {
      state.authModal.submitting = false;
      state.authModal.error = e.message || 'Pendaftaran gagal.';
      renderAuthModal();
    }
  }

  async function submitSendAuthOtp(ev, purpose) {
    if (ev && ev.preventDefault) ev.preventDefault();
    const emailEl = document.getElementById('auth-otp-email');
    const email = (emailEl ? emailEl.value.trim() : '') || state.authModal.otpEmail;
    if (!email) { state.authModal.error = 'Masukkan alamat email terdaftar.'; renderAuthModal(); return; }
    state.authModal.otpEmail = email;
    state.authModal.submitting = true; state.authModal.error = ''; renderAuthModal();
    try {
      const res = await apiPost({ action: 'sendAuthEmailOtp', email, purpose });
      state.authModal.submitting = false;
      state.authModal.otpSent = true;
      state.authModal.otpDigits = ['', '', '', '', '', ''];
      startAuthOtpTimer(res.ttl_seconds || 30);
      showToast(`Kode OTP dikirim ke ${email} (berlaku ${res.ttl_seconds || 30} detik).`, 'success');
      renderAuthModal();
      const firstBox = document.getElementById('auth-otp-0');
      if (firstBox) firstBox.focus();
    } catch (e) {
      state.authModal.submitting = false;
      state.authModal.error = e.message || 'Gagal mengirim OTP.';
      renderAuthModal();
    }
  }

  async function submitVerifyAuthOtp(ev, purpose) {
    if (ev && ev.preventDefault) ev.preventDefault();
    const otpCode = state.authModal.otpDigits.join('');
    if (!/^\d{6}$/.test(otpCode)) { state.authModal.error = 'Lengkapi 6 digit kode OTP.'; renderAuthModal(); return; }
    let newPin = '';
    if (purpose === 'RESET_PIN') {
      newPin = String(((document.getElementById('auth-reset-newpin') || {}).value) || '').trim();
      if (!/^\d{6}$/.test(newPin)) { state.authModal.error = 'PIN baru wajib 6 digit angka.'; renderAuthModal(); return; }
    }
    state.authModal.submitting = true; state.authModal.error = ''; renderAuthModal();
    try {
      const res = await apiPost({
        action: 'verifyAuthEmailOtp',
        email: state.authModal.otpEmail,
        otp_code: otpCode,
        purpose,
        new_pin: newPin
      });
      state.authModal.submitting = false;
      if (purpose === 'LOGIN_OTP') {
        finishAuthSuccess(res.customer);
      } else {
        clearAuthOtpTimer();
        showToast(res.message || 'Password berhasil direset! Silakan Log In.', 'success');
        openAuthModal('login');
      }
    } catch (e) {
      state.authModal.submitting = false;
      state.authModal.error = e.message || 'Verifikasi OTP gagal.';
      renderAuthModal();
    }
  }

  async function resendCurrentAuthOtp() {
    const am = state.authModal;
    if (am.tab === 'register') return submitRegStep1();
    if (am.tab === 'login_otp') return submitSendAuthOtp(null, 'LOGIN_OTP');
    if (am.tab === 'reset') return submitSendAuthOtp(null, 'RESET_PIN');
  }

  function onAuthOtpInput(idx, el) {
    const val = String(el.value || '').replace(/[^\d]/g, '').slice(-1);
    el.value = val;
    state.authModal.otpDigits[idx] = val;
    if (val && idx < 5) {
      const next = document.getElementById('auth-otp-' + (idx + 1));
      if (next) next.focus();
    }
  }

  function onAuthOtpKey(idx, ev) {
    if (ev.key === 'Backspace' && !ev.target.value && idx > 0) {
      const prev = document.getElementById('auth-otp-' + (idx - 1));
      if (prev) prev.focus();
    }
  }

  function onAuthOtpPaste(ev) {
    const text = (ev.clipboardData || global.clipboardData || { getData: () => '' }).getData('text');
    const digits = String(text || '').replace(/[^\d]/g, '').slice(0, 6);
    if (!digits) return;
    ev.preventDefault();
    for (let i = 0; i < 6; i++) {
      state.authModal.otpDigits[i] = digits[i] || '';
      const box = document.getElementById('auth-otp-' + i);
      if (box) box.value = state.authModal.otpDigits[i];
    }
    const last = document.getElementById('auth-otp-' + Math.min(5, digits.length - 1));
    if (last) last.focus();
  }

  function clearAccountOtpTimer() {
    if (state.acctModal.otpTimer) {
      clearInterval(state.acctModal.otpTimer);
      state.acctModal.otpTimer = null;
    }
  }

  function openAccountSettingsModal() {
    if (!state.customer) { openAuthModal('login'); return; }
    clearAccountOtpTimer();
    state.acctModal = {
      section: 'profile',
      avatarPreview: state.customer.foto_url || '',
      avatarBase64: '',
      avatarSizeKb: 0,
      savingProfile: false,
      otpSent: false,
      otpEmail: '',
      otpRemaining: 0,
      otpTimer: null,
      otpDigits: ['', '', '', '', '', ''],
      sendingOtp: false,
      verifyingOtp: false,
      savingPin: false,
      error: ''
    };
    renderAccountSettingsModal();
    const root = document.getElementById('store-modal-root');
    if (root) root.classList.remove('hidden');
    renderFloatingFoodBar();
  }

  function renderAccountSettingsModal() {
    const root = document.getElementById('store-modal-root');
    const c = state.customer;
    if (!root || !c) return;
    const am = state.acctModal;
    const ccOpts = ['+62', '+60', '+65', '+966', '+1'];
    const curCc = c.kode_negara || '+62';
    const hasPin = c.has_pin !== false;

    root.innerHTML = `
      <div class="w-full max-w-lg store-surface rounded-t-3xl sm:rounded-3xl shadow-2xl overflow-hidden max-h-[92vh] flex flex-col">
        <div class="i10-grad text-white p-4 flex items-center justify-between border-b-2 i10-gold-border">
          <div class="flex items-center gap-2.5 min-w-0">
            ${am.avatarPreview
              ? `<img src="${escapeHtml(am.avatarPreview)}" alt="Avatar" class="w-10 h-10 rounded-full object-cover border-2 i10-gold-border shrink-0" />`
              : `<div class="w-10 h-10 rounded-full bg-white/15 border-2 i10-gold-border flex items-center justify-center font-black text-sm shrink-0" style="color:var(--store-accent)">${escapeHtml(getInitials(c.nama))}</div>`}
            <div class="min-w-0">
              <div class="text-sm font-black truncate">${escapeHtml(c.nama)}</div>
              <div class="text-[10px] opacity-85 truncate">${escapeHtml(c.email)} &bull; ${escapeHtml(curCc + ' ' + (c.no_telp || ''))}</div>
            </div>
          </div>
          <button type="button" onclick="window.I10Store.closeModal()" class="w-8 h-8 rounded-xl bg-white/15 hover:bg-white/25 flex items-center justify-center cursor-pointer shrink-0"><i class="fas fa-times"></i></button>
        </div>

        <div class="p-4 sm:p-5 overflow-y-auto space-y-4">
          ${am.error ? `<div class="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-xs font-bold text-rose-700">${escapeHtml(am.error)}</div>` : ''}

          <!-- 1. UBAH FOTO & PROFIL -->
          <form onsubmit="window.I10Store.submitUpdateProfile(event)" class="rounded-2xl p-4 bg-black/[0.02] border border-black/10 space-y-3">
            <div class="text-xs font-black i10-text-secondary"><i class="fas fa-user-pen i10-text-primary mr-1.5"></i>1. Ubah Foto &amp; Profil</div>
            <div class="flex items-center gap-3">
              <div class="w-14 h-14 rounded-full overflow-hidden border-2 i10-gold-border shrink-0 flex items-center justify-center i10-grad font-black text-base" style="color:var(--store-accent)">
                ${am.avatarPreview ? `<img src="${escapeHtml(am.avatarPreview)}" alt="Preview" class="w-full h-full object-cover" />` : escapeHtml(getInitials(c.nama))}
              </div>
              <div class="min-w-0 flex-1 space-y-1">
                <input type="file" id="acct-avatar-file" accept="image/*" onchange="window.I10Store.onSelectAvatarFile(this)" class="w-full text-[11px] file:mr-2 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:text-[11px] file:font-black file:bg-[#800000] file:text-[#FFD700] cursor-pointer" />
                <div class="text-[10px] store-text-muted">${am.avatarBase64 ? `Siap diunggah (256x256 JPEG, ${am.avatarSizeKb} KB &lt; 70 KB)` : 'Auto-kompres 256x256 JPEG (&lt; 70 KB).'}</div>
              </div>
            </div>
            <input type="text" id="acct-nama" required value="${escapeHtml(c.nama)}" placeholder="Nama Lengkap *" class="w-full px-3 py-2 rounded-xl bg-white border border-gray-200 text-xs font-bold text-slate-900" />
            <div class="flex gap-2">
              <select id="acct-cc" class="w-24 px-2 py-2 rounded-xl bg-white border border-gray-200 text-xs font-black text-slate-900">
                ${ccOpts.map((cc) => `<option value="${cc}" ${curCc === cc ? 'selected' : ''}>${cc}</option>`).join('')}
              </select>
              <input type="tel" id="acct-phone" required value="${escapeHtml(c.no_telp || '')}" placeholder="No. Telephone (tanpa 0) *" class="flex-1 px-3 py-2 rounded-xl bg-white border border-gray-200 text-xs font-bold text-slate-900" />
            </div>
            ${hasPin
              ? '<input type="password" id="acct-prof-pin" required inputmode="numeric" maxlength="6" placeholder="Konfirmasi PIN / Password saat ini *" class="w-full px-3 py-2 rounded-xl bg-white border border-gray-200 text-xs font-mono font-bold text-slate-900" />'
              : '<div class="text-[11px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-1.5"><i class="fab fa-google mr-1"></i>Akun Google aktif — ubah profil langsung tanpa perlu PIN lama.</div>'}
            <button type="submit" ${am.savingProfile ? 'disabled' : ''} class="w-full py-2.5 rounded-xl store-btn-primary text-xs font-black shadow-xs cursor-pointer">
              <i class="fas ${am.savingProfile ? 'fa-spinner fa-spin' : 'fa-save'} mr-1"></i>${am.savingProfile ? 'Menyimpan Profil...' : 'Simpan Foto & Profil'}
            </button>
          </form>

          <!-- 2. GANTI EMAIL (OTP 30 DETIK) -->
          <div class="rounded-2xl p-4 bg-black/[0.02] border border-black/10 space-y-3">
            <div class="flex items-center justify-between gap-2">
              <div class="text-xs font-black i10-text-secondary"><i class="fas fa-envelope-circle-check i10-text-primary mr-1.5"></i>2. Ganti Email (OTP 30 Detik)</div>
              ${am.otpSent ? `<span id="acct-otp-timer" class="px-2 py-0.5 rounded-full text-[10px] font-black ${am.otpRemaining > 0 ? 'bg-amber-100 text-amber-900' : 'bg-rose-100 text-rose-700'}">${am.otpRemaining > 0 ? ('00:' + String(am.otpRemaining).padStart(2, '0')) : 'Kedaluwarsa'}</span>` : ''}
            </div>
            <form onsubmit="window.I10Store.requestEmailOtp(event)" class="space-y-2">
              <input type="email" id="acct-new-email" required value="${escapeHtml(am.otpEmail)}" placeholder="Email Baru *" class="w-full px-3 py-2 rounded-xl bg-white border border-gray-200 text-xs font-bold text-slate-900" />
              <div class="flex gap-2">
                ${hasPin ? '<input type="password" id="acct-email-pin" required inputmode="numeric" maxlength="6" placeholder="PIN saat ini *" class="flex-1 px-3 py-2 rounded-xl bg-white border border-gray-200 text-xs font-mono font-bold text-slate-900" />' : '<span class="flex-1 text-[11px] font-bold text-slate-500 self-center">Verifikasi langsung via OTP email baru</span>'}
                <button type="submit" ${am.sendingOtp ? 'disabled' : ''} class="px-4 py-2 rounded-xl store-btn-secondary text-xs font-black cursor-pointer shrink-0">
                  ${am.sendingOtp ? 'Mengirim...' : 'Kirim Kode OTP'}
                </button>
              </div>
            </form>
            ${am.otpSent ? `
              <form onsubmit="window.I10Store.verifyEmailOtp(event)" class="pt-2 border-t border-black/10 space-y-2.5">
                <div class="text-[11px] font-bold store-text-muted">Masukkan 6 digit kode OTP dari <strong>${escapeHtml(am.otpEmail)}</strong>:</div>
                <div class="grid grid-cols-6 gap-1.5">
                  ${[0, 1, 2, 3, 4, 5].map((i) => `<input type="text" id="acct-otp-${i}" inputmode="numeric" maxlength="1" value="${escapeHtml(am.otpDigits[i] || '')}" oninput="window.I10Store.onOtpBoxInput(${i}, this)" onkeydown="window.I10Store.onOtpBoxKey(${i}, event)" onpaste="window.I10Store.onOtpBoxPaste(event)" class="h-11 text-center rounded-xl bg-white border-2 border-gray-300 focus:border-[#800000] text-base font-mono font-black text-slate-900 focus:outline-none" />`).join('')}
                </div>
                <button type="submit" ${am.verifyingOtp || am.otpRemaining <= 0 ? 'disabled' : ''} class="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:bg-gray-300 text-white text-xs font-black cursor-pointer">
                  <i class="fas ${am.verifyingOtp ? 'fa-spinner fa-spin' : 'fa-check-double'} mr-1"></i>${am.verifyingOtp ? 'Memverifikasi OTP...' : 'Verifikasi & Ganti Email'}
                </button>
              </form>
            ` : ''}
          </div>

          <!-- 3. GANTI / BUAT PASSWORD / PIN -->
          <form onsubmit="window.I10Store.submitChangePin(event)" class="rounded-2xl p-4 bg-black/[0.02] border border-black/10 space-y-2.5">
            <div class="text-xs font-black i10-text-secondary"><i class="fas fa-key i10-text-primary mr-1.5"></i>${hasPin ? '3. Ganti Password / PIN (6 Digit)' : '3. Buat Password / PIN 6 Digit (Opsional)'}</div>
            ${hasPin
              ? '<input type="password" id="acct-old-pin" required inputmode="numeric" maxlength="6" pattern="\\d{6}" placeholder="PIN Lama (6 digit) *" class="w-full px-3 py-2 rounded-xl bg-white border border-gray-200 text-xs font-mono font-bold text-slate-900" />'
              : '<div class="text-[11px] text-slate-600 bg-blue-50 border border-blue-200 rounded-xl px-3 py-2">Anda masuk dengan Google dan belum memiliki PIN. Buat PIN 6 digit opsional agar juga bisa Log In memakai No. HP / Email.</div>'}
            <div class="grid grid-cols-2 gap-2">
              <input type="password" id="acct-new-pin" required inputmode="numeric" maxlength="6" pattern="\\d{6}" placeholder="PIN Baru (6 digit) *" class="px-3 py-2 rounded-xl bg-white border border-gray-200 text-xs font-mono font-bold text-slate-900" />
              <input type="password" id="acct-new-pin2" required inputmode="numeric" maxlength="6" pattern="\\d{6}" placeholder="Konfirmasi PIN Baru *" class="px-3 py-2 rounded-xl bg-white border border-gray-200 text-xs font-mono font-bold text-slate-900" />
            </div>
            <button type="submit" ${am.savingPin ? 'disabled' : ''} class="w-full py-2.5 rounded-xl store-btn-secondary text-xs font-black cursor-pointer">
              <i class="fas ${am.savingPin ? 'fa-spinner fa-spin' : 'fa-shield-halved'} mr-1"></i>${am.savingPin ? 'Menyimpan PIN...' : (hasPin ? 'Simpan PIN Baru' : 'Buat PIN 6 Digit')}
            </button>
          </form>

          <!-- KEDAI MAKANAN MITRA (PORTAL KEDAI SAYA) -->
          <div class="rounded-2xl p-3.5 bg-amber-50/90 border-2 border-amber-300 flex items-center justify-between gap-3">
            <div class="min-w-0">
              <div class="text-xs font-extrabold text-[#800000] font-display">${state.myMitra ? 'Kelola Kedai Makanan Saya' : 'Buka Kedai Makanan Mitra'}</div>
              <div class="text-[11px] text-amber-950/80 truncate">${state.myMitra ? (escapeHtml(state.myMitra.nama_lapak) + ' • Status: ' + escapeHtml(state.myMitra.status_approval)) : 'Jualan menu makanan di ekosistem I10-Store'}</div>
            </div>
            <button type="button" onclick="window.I10Store.openMitraPortal()" class="px-3.5 py-2 rounded-xl i10-grad text-[#FFD700] text-[11px] font-extrabold shadow inline-flex items-center justify-center gap-2 cursor-pointer shrink-0">
              ${svgIcon('store', 'w-4 h-4 shrink-0')}<span>${state.myMitra ? 'Kelola Kedai Saya' : 'Buka Kedai Makanan'}</span>
            </button>
          </div>

          <!-- 4. KELUAR (LOGOUT) -->
          <button type="button" onclick="window.I10Store.logoutCustomer()" class="w-full py-3 rounded-xl bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 text-xs font-black cursor-pointer">
            <i class="fas fa-right-from-bracket mr-1.5"></i>Keluar (Logout) dari Akun
          </button>
        </div>
      </div>`;
  }

  async function onSelectAvatarFile(inputEl) {
    const file = inputEl && inputEl.files && inputEl.files[0];
    if (!file) return;
    try {
      const comp = await compressAvatar256(file);
      state.acctModal.avatarPreview = comp.dataUrl;
      state.acctModal.avatarBase64 = comp.dataUrl;
      state.acctModal.avatarSizeKb = comp.sizeKb;
      state.acctModal.error = '';
      renderAccountSettingsModal();
    } catch (e) {
      showToast(e.message || 'Gagal memproses foto profil.', 'error');
    }
  }

  async function submitUpdateProfile(ev) {
    if (ev && ev.preventDefault) ev.preventDefault();
    if (!state.customer) return;
    const g = (id) => String(((document.getElementById(id) || {}).value) || '').trim();
    state.acctModal.savingProfile = true; state.acctModal.error = ''; renderAccountSettingsModal();
    try {
      const res = await apiPost({
        action: 'updateCustomerProfile',
        id_pelanggan: state.customer.id_pelanggan,
        current_pin: g('acct-prof-pin'),
        nama: g('acct-nama'),
        kode_negara: g('acct-cc') || '+62',
        no_telp: g('acct-phone'),
        foto_base64: state.acctModal.avatarBase64 || ''
      });
      setCustomerSession(res.customer);
      state.acctModal.savingProfile = false;
      state.acctModal.avatarBase64 = '';
      state.acctModal.avatarPreview = res.customer.foto_url || '';
      showToast('Foto & profil berhasil diperbarui!', 'success');
      renderAccountSettingsModal();
    } catch (e) {
      state.acctModal.savingProfile = false;
      state.acctModal.error = e.message || 'Gagal memperbarui profil.';
      renderAccountSettingsModal();
    }
  }

  async function requestEmailOtp(ev) {
    if (ev && ev.preventDefault) ev.preventDefault();
    if (!state.customer) return;
    const newEmail = String(((document.getElementById('acct-new-email') || {}).value) || '').trim();
    const pin = String(((document.getElementById('acct-email-pin') || {}).value) || '').trim();
    state.acctModal.sendingOtp = true; state.acctModal.error = ''; state.acctModal.otpEmail = newEmail;
    renderAccountSettingsModal();
    try {
      const res = await apiPost({
        action: 'requestEmailChangeOtp',
        id_pelanggan: state.customer.id_pelanggan,
        current_pin: pin,
        new_email: newEmail
      });
      clearAccountOtpTimer();
      state.acctModal.sendingOtp = false;
      state.acctModal.otpSent = true;
      state.acctModal.otpEmail = res.new_email || newEmail;
      state.acctModal.otpDigits = ['', '', '', '', '', ''];
      state.acctModal.otpRemaining = Number(res.ttl_seconds) || 30;
      showToast(`Kode OTP terkirim ke ${state.acctModal.otpEmail} (berlaku 30 detik).`, 'success');
      renderAccountSettingsModal();
      const firstBox = document.getElementById('acct-otp-0');
      if (firstBox) firstBox.focus();

      state.acctModal.otpTimer = setInterval(() => {
        state.acctModal.otpRemaining = Math.max(0, state.acctModal.otpRemaining - 1);
        const tEl = document.getElementById('acct-otp-timer');
        if (tEl) {
          tEl.textContent = state.acctModal.otpRemaining > 0
            ? ('00:' + String(state.acctModal.otpRemaining).padStart(2, '0'))
            : 'Kedaluwarsa';
        }
        if (state.acctModal.otpRemaining <= 0) {
          clearAccountOtpTimer();
          renderAccountSettingsModal();
        }
      }, 1000);
    } catch (e) {
      state.acctModal.sendingOtp = false;
      state.acctModal.error = e.message || 'Gagal mengirim OTP email.';
      renderAccountSettingsModal();
    }
  }

  function onOtpBoxInput(idx, el) {
    const val = String(el.value || '').replace(/[^\d]/g, '').slice(-1);
    el.value = val;
    state.acctModal.otpDigits[idx] = val;
    if (val && idx < 5) {
      const next = document.getElementById('acct-otp-' + (idx + 1));
      if (next) next.focus();
    }
  }

  function onOtpBoxKey(idx, ev) {
    if (ev.key === 'Backspace' && !ev.target.value && idx > 0) {
      const prev = document.getElementById('acct-otp-' + (idx - 1));
      if (prev) prev.focus();
    }
  }

  function onOtpBoxPaste(ev) {
    const text = (ev.clipboardData || global.clipboardData || { getData: () => '' }).getData('text');
    const digits = String(text || '').replace(/[^\d]/g, '').slice(0, 6);
    if (!digits) return;
    ev.preventDefault();
    for (let i = 0; i < 6; i++) {
      state.acctModal.otpDigits[i] = digits[i] || '';
      const box = document.getElementById('acct-otp-' + i);
      if (box) box.value = state.acctModal.otpDigits[i];
    }
    const last = document.getElementById('acct-otp-' + Math.min(5, digits.length - 1));
    if (last) last.focus();
  }

  async function verifyEmailOtp(ev) {
    if (ev && ev.preventDefault) ev.preventDefault();
    if (!state.customer) return;
    const otp = state.acctModal.otpDigits.join('');
    if (!/^\d{6}$/.test(otp)) { state.acctModal.error = 'Lengkapi 6 kotak kode OTP terlebih dahulu.'; renderAccountSettingsModal(); return; }
    state.acctModal.verifyingOtp = true; state.acctModal.error = ''; renderAccountSettingsModal();
    try {
      const res = await apiPost({
        action: 'verifyEmailChangeOtp',
        id_pelanggan: state.customer.id_pelanggan,
        otp
      });
      clearAccountOtpTimer();
      setCustomerSession(res.customer);
      state.acctModal.verifyingOtp = false;
      state.acctModal.otpSent = false;
      state.acctModal.otpEmail = '';
      state.acctModal.otpDigits = ['', '', '', '', '', ''];
      showToast('Email akun berhasil diperbarui & terverifikasi!', 'success');
      renderAccountSettingsModal();
    } catch (e) {
      state.acctModal.verifyingOtp = false;
      state.acctModal.error = e.message || 'Verifikasi OTP gagal.';
      renderAccountSettingsModal();
    }
  }

  async function submitChangePin(ev) {
    if (ev && ev.preventDefault) ev.preventDefault();
    if (!state.customer) return;
    const g = (id) => String(((document.getElementById(id) || {}).value) || '').trim();
    const oldPin = g('acct-old-pin');
    const newPin = g('acct-new-pin');
    const newPin2 = g('acct-new-pin2');
    if (!/^\d{6}$/.test(newPin)) { state.acctModal.error = 'PIN baru wajib 6 digit angka.'; renderAccountSettingsModal(); return; }
    if (newPin !== newPin2) { state.acctModal.error = 'Konfirmasi PIN baru tidak cocok.'; renderAccountSettingsModal(); return; }
    state.acctModal.savingPin = true; state.acctModal.error = ''; renderAccountSettingsModal();
    try {
      const res = await apiPost({
        action: 'changeCustomerPassword',
        id_pelanggan: state.customer.id_pelanggan,
        current_pin: oldPin,
        new_pin: newPin
      });
      if (res && res.customer) setCustomerSession(res.customer);
      state.acctModal.savingPin = false;
      showToast((res && res.message) || 'Password / PIN berhasil diperbarui!', 'success');
      renderAccountSettingsModal();
    } catch (e) {
      state.acctModal.savingPin = false;
      state.acctModal.error = e.message || 'Gagal mengganti PIN.';
      renderAccountSettingsModal();
    }
  }

  function logoutCustomer() {
    clearAccountOtpTimer();
    clearAuthOtpTimer();
    clearCustomerSession();
    state.pendingCheckoutAfterAuth = false;
    closeModal();
    showToast('Anda telah keluar dari akun.', 'info');
  }

  async function submitProductReview(ev) {
    if (ev && ev.preventDefault) ev.preventDefault();
    if (state.detail.reviewSubmitting || !state.detail.productId) return;

    const orderOrWa = String(((document.getElementById('rev-order-wa') || {}).value) || state.detail.reviewOrderOrWa || '').trim();
    const nama = String(((document.getElementById('rev-name') || {}).value) || state.detail.reviewName || '').trim();
    const komentar = String(((document.getElementById('rev-comment') || {}).value) || state.detail.reviewComment || '').trim();
    const rating = Math.max(1, Math.min(5, Math.round(Number(state.detail.reviewRating) || 5)));

    state.detail.reviewOrderOrWa = orderOrWa;
    state.detail.reviewName = nama;
    state.detail.reviewComment = komentar;

    if (!orderOrWa) {
      showToast('Masukkan ID Order atau Nomor WhatsApp pembelian Anda.', 'warning');
      return;
    }

    state.detail.reviewSubmitting = true;
    renderMain();

    const activeProd = getEffectiveProducts().find((p) => p.product_id === state.detail.productId);
    if ((activeProd && activeProd.is_dummy) || isDummyOrderId(orderOrWa)) {
      const cust = getCustomerSession();
      const simRev = {
        id_ulasan: 'PRV-REV-' + Date.now().toString().slice(-4),
        tanggal_wib: new Date().toLocaleString('id-ID', { dateStyle: 'short', timeStyle: 'short' }) + ' WIB',
        nama_pembeli: nama || (cust && cust.nama) || 'Pembeli Preview',
        no_wa_masked: '0812****PRV',
        rating: rating,
        komentar: komentar
      };
      if (activeProd) {
        activeProd.recent_reviews = [simRev, ...(activeProd.recent_reviews || [])].slice(0, 10);
        const oldCnt = Math.max(0, Number(activeProd.rating_count) || 0);
        const oldSum = (Number(activeProd.rating_avg) || 0) * oldCnt;
        activeProd.rating_count = oldCnt + 1;
        activeProd.rating_avg = Math.round(((oldSum + rating) / activeProd.rating_count) * 10) / 10;
        activeProd.skor_rekomendasi = Math.round(((activeProd.rating_avg * 20) + Math.min(activeProd.total_terjual || 0, 50)) * 10) / 10;
      }
      state.detail.reviewComment = '';
      state.detail.reviewRating = 5;
      state.detail.reviewSubmitting = false;
      showToast('Ulasan simulasi Preview tersimpan lokal (tidak mengubah Google Sheets)!', 'success');
      renderMain();
      return;
    }

    try {
      const res = await apiPost({
        action: 'submitProductReview',
        id_produk: state.detail.productId,
        order_or_wa: orderOrWa,
        nama_pembeli: nama,
        rating: rating,
        komentar: komentar
      });

      // Optimistic update jika Firebase belum mendorong snapshot baru
      const prod = getEffectiveProducts().find((p) => p.product_id === state.detail.productId);
      if (prod && res.review) {
        prod.recent_reviews = [res.review, ...(prod.recent_reviews || [])].slice(0, 10);
        if (res.product_stats) {
          prod.total_terjual = res.product_stats.total_terjual;
          prod.rating_avg = res.product_stats.rating_avg;
          prod.rating_count = res.product_stats.rating_count;
          prod.skor_rekomendasi = res.product_stats.skor_rekomendasi;
        }
      }

      state.detail.reviewComment = '';
      state.detail.reviewRating = 5;
      state.detail.reviewSubmitting = false;
      showToast('Terima kasih! Ulasan Anda berhasil disimpan & ditampilkan.', 'success');
      renderMain();
    } catch (e) {
      state.detail.reviewSubmitting = false;
      showToast(e.message || 'Gagal mengirim ulasan.', 'error');
      renderMain();
    }
  }

  function selectVariant(productId, skuId) {
    state.selectedVariantByProd[productId] = skuId;
    renderMain();
  }

  function makeCartKey(skuId, note) {
    return String(skuId || '') + '::' + String(note || '').trim().toLowerCase();
  }

  function getTotalCartQtyForSku(skuId) {
    return state.cart.filter((c) => c.sku_id === skuId).reduce((acc, c) => acc + (Number(c.qty) || 0), 0);
  }

  function addToCart(productId, customNote) {
    const prod = getEffectiveProducts().find((p) => p.product_id === productId);
    if (!prod) return;
    const variants = prod.variants || [];
    const chosenSkuId = state.selectedVariantByProd[productId] || (variants[0] && variants[0].sku_id);
    const variant = variants.find((v) => v.sku_id === chosenSkuId) || variants[0];
    if (!variant) {
      showToast('Produk belum memiliki varian SKU aktif.', 'warning');
      return;
    }

    const avail = getLiveStock(variant.sku_id, variant.stok_tersedia);
    if (avail <= 0) {
      showToast('Maaf, stok / kuota varian ini sedang habis.', 'error');
      return;
    }

    const prodCat = prod.canonical_category || canonicalCategory(prod.kategori);
    const prodLapakId = String(prod.id_lapak || 'LAPAK_PUSAT');
    const prodLapakNama = String(prod.nama_lapak || 'Toko Resmi MQ12');

    if (state.cart.length > 0 && state.cart[0].kategori !== prodCat) {
      showToast(`Aturan 1 CO = 1 Kategori! Keranjang saat ini berisi kategori "${getCategoryDisplayName(state.cart[0].kategori)}". Kosongkan keranjang dulu untuk belanja "${getCategoryDisplayName(prodCat)}".`, 'warning');
      return;
    }

    // Aturan 1 Checkout = 1 Kedai (khusus multi-lapak)
    const curLapakId = state.cart.length > 0 ? String(state.cart[0].id_lapak || 'LAPAK_PUSAT') : '';
    if (curLapakId && curLapakId !== prodLapakId) {
      const okReplace = typeof global.confirm === 'function'
        ? global.confirm(`Keranjang berisi menu dari "${state.cart[0].nama_lapak || 'Toko Resmi MQ12'}". Ganti isi keranjang dengan menu dari "${prodLapakNama}"?`)
        : true;
      if (!okReplace) return;
      state.cart = [];
    }

    const cleanNote = String(customNote || '').trim();
    const cartKey = makeCartKey(variant.sku_id, cleanNote);
    const totalSkuInCart = getTotalCartQtyForSku(variant.sku_id);
    if (totalSkuInCart + 1 > avail) {
      showToast(`Maksimal stok tersedia: ${avail}.`, 'warning');
      return;
    }

    const existing = state.cart.find((c) => (c.cart_key || makeCartKey(c.sku_id, c.catatan_item)) === cartKey);
    if (existing) {
      existing.qty += 1;
    } else {
      state.cart.push({
        cart_key: cartKey,
        product_id: prod.product_id,
        sku_id: variant.sku_id,
        id_lapak: prodLapakId,
        nama_lapak: prodLapakNama,
        lapak_koordinat: String(prod.lapak_koordinat || ''),
        catatan_item: cleanNote,
        is_dummy: Boolean(prod.is_dummy),
        nama_produk: prod.nama_produk,
        nama_varian: variant.nama_varian || 'Reguler',
        kategori: prodCat,
        raw_kategori: prod.kategori,
        harga_jual: Number(variant.harga_jual) || 0,
        berat_gram: Number(variant.berat_gram || prod.berat_gram_default) || 200,
        foto_url: variant.foto_varian_url || prod.foto_url || '',
        qty: 1
      });
      if (prodCat === 'Produk Digital') state.checkout.deliveryMethod = 'DIGITAL';
      else if (prodCat === 'Fashion') state.checkout.deliveryMethod = 'EKSPEDISI';
      else if (prodCat === 'F&B' && state.foodLocation.lat && !state.foodLocation.isLuarKota) {
        const km = computeFoodDistanceKm(prod.lapak_koordinat);
        const calc = calculateLocalCourierFee(km);
        if (calc.allowed) {
          state.checkout.deliveryMethod = 'KURIR_LOKAL';
          state.checkout.distanceKm = km;
          state.checkout.distanceSource = state.foodLocation.label || 'Lokasi Antar';
          state.checkout.localShippingCost = calc.fee;
        } else {
          state.checkout.deliveryMethod = 'AMBIL_SENDIRI';
          state.checkout.localShippingCost = 0;
        }
      } else {
        state.checkout.deliveryMethod = 'AMBIL_SENDIRI';
      }
    }

    localStorage.removeItem(LS.IDEM);
    saveCart();
    renderFloatingFoodBar();
    if (state.view === 'catalog' && state.activeCategory === 'F&B') renderMain();
    showToast(`${prod.nama_produk} masuk keranjang!`, 'success');
  }

  function updateCartQty(skuOrKey, delta) {
    const idx = state.cart.findIndex((c) => (c.cart_key || makeCartKey(c.sku_id, c.catatan_item)) === skuOrKey || c.sku_id === skuOrKey);
    if (idx === -1) return;
    const item = state.cart[idx];
    const avail = getLiveStock(item.sku_id, 999);
    const totalSku = getTotalCartQtyForSku(item.sku_id);
    const nextQty = item.qty + delta;
    if (nextQty <= 0) {
      state.cart.splice(idx, 1);
    } else if (delta > 0 && totalSku + delta > avail) {
      showToast(`Stok tersedia hanya ${avail}.`, 'warning');
      return;
    } else {
      item.qty = nextQty;
    }
    localStorage.removeItem(LS.IDEM);
    saveCart();
    renderFloatingFoodBar();
    const root = document.getElementById('store-modal-root');
    if (root && !root.classList.contains('hidden')) renderCartModal();
    else if (state.view === 'catalog') renderMain();
  }

  function clearCart() {
    state.cart = [];
    localStorage.removeItem(LS.IDEM);
    saveCart();
    renderFloatingFoodBar();
    closeModal();
    if (state.view === 'catalog') renderMain();
    showToast('Keranjang dikosongkan.', 'info');
  }

  /* ==================== CHECKOUT & SHIPPING LOGIC ==================== */

  function getCartTotals() {
    const subtotal = state.cart.reduce((sum, i) => sum + i.harga_jual * i.qty, 0);
    const totalWeight = state.cart.reduce((sum, i) => sum + i.berat_gram * i.qty, 0);
    const cat = state.cart[0] ? state.cart[0].kategori : '';
    let ongkir = 0;
    let kurirNama = 'PICKUP';
    let kurirLayanan = 'AMBIL_SENDIRI';
    let metodePengiriman = state.checkout.deliveryMethod;

    if (cat === 'Produk Digital') {
      ongkir = 0;
      kurirNama = 'DIGITAL';
      kurirLayanan = 'INSTAN';
      metodePengiriman = 'DIGITAL';
    } else if (metodePengiriman === 'AMBIL_SENDIRI') {
      ongkir = 0;
      kurirNama = 'PICKUP';
      kurirLayanan = cat === 'Jasa' ? 'ANTAR_SENDIRI' : 'AMBIL_SENDIRI';
    } else if (metodePengiriman === 'KURIR_LOKAL') {
      ongkir = state.checkout.localShippingCost || state.tarifKurir.tarif_dasar;
      kurirNama = 'INTERNAL';
      kurirLayanan = `${cat === 'Jasa' ? 'JEMPUT' : 'KURIR'} (${state.checkout.distanceKm || 0} km)`;
    } else if (metodePengiriman === 'EKSPEDISI') {
      const q = state.checkout.expQuotes[state.checkout.selectedQuoteIdx];
      if (q) {
        ongkir = Number(q.ongkir) || 0;
        kurirNama = q.kurir || 'JNE';
        kurirLayanan = q.layanan || 'REG';
      }
    }

    return { subtotal, totalWeight, cat, ongkir, totalBayar: subtotal + ongkir, kurirNama, kurirLayanan, metodePengiriman };
  }

  function setDeliveryMethod(method) {
    state.checkout.deliveryMethod = method;
    if (method === 'KURIR_LOKAL' && state.profile.lat && state.profile.lng) {
      recalcLocalDistance(Number(state.profile.lat), Number(state.profile.lng));
    } else {
      renderCartModal();
    }
  }

  async function detectGpsForShipping() {
    if (!navigator.geolocation) {
      showToast('Browser tidak mendukung GPS. Isi koordinat manual.', 'warning');
      return;
    }
    showToast('Mengambil lokasi GPS Anda...', 'info');
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        state.profile.lat = pos.coords.latitude.toFixed(6);
        state.profile.lng = pos.coords.longitude.toFixed(6);
        lsSet(LS.PROFILE, state.profile);
        await recalcLocalDistance(pos.coords.latitude, pos.coords.longitude);
      },
      () => showToast('Izin GPS ditolak. Masukkan jarak/koordinat manual.', 'error'),
      { enableHighAccuracy: true, timeout: 10000 }
    );
  }

  async function recalcLocalDistance(lat, lng) {
    if (isNaN(lat) || isNaN(lng)) return;
    const res = await computeDistanceKm(lat, lng);
    state.checkout.distanceKm = res.km;
    state.checkout.distanceSource = res.source;
    const calc = calculateLocalCourierFee(res.km);
    if (!calc.allowed) {
      state.checkout.localShippingCost = 0;
      showToast(calc.reason, 'error');
    } else {
      state.checkout.localShippingCost = calc.fee;
      showToast(`Jarak ${res.km} km (${res.source}) • Ongkir ${rp(calc.fee)}`, 'success');
    }
    renderCartModal();
  }

  async function fetchExpeditionQuotes() {
    const kotaInp = document.getElementById('co-kota');
    const kota = kotaInp ? kotaInp.value.trim() : state.profile.kota;
    if (!kota) {
      showToast('Isi Kota Tujuan terlebih dahulu untuk cek ongkir ekspedisi.', 'warning');
      return;
    }
    state.profile.kota = kota;
    lsSet(LS.PROFILE, state.profile);
    const { totalWeight, subtotal } = getCartTotals();
    state.checkout.loadingQuotes = true;
    renderCartModal();
    try {
      const res = await apiGet({
        action: 'getLogisticsQuote',
        kategori: 'Fashion',
        destination_id: kota,
        kota_tujuan: kota,
        berat_gram: Math.max(100, totalWeight),
        subtotal: subtotal
      });
      const expOnly = (res.quotes || []).filter((q) => q.kurir !== 'PICKUP' && q.kurir !== 'INTERNAL');
      state.checkout.expQuotes = expOnly;
      state.checkout.selectedQuoteIdx = 0;
      showToast(`Ditemukan ${expOnly.length} opsi ekspedisi untuk ${kota}.`, 'success');
    } catch (e) {
      showToast(e.message || 'Gagal memuat tarif ekspedisi.', 'error');
    }
    state.checkout.loadingQuotes = false;
    renderCartModal();
  }

  function selectExpeditionQuote(idx) {
    state.checkout.selectedQuoteIdx = Number(idx) || 0;
    renderCartModal();
  }

  async function submitCheckout(ev) {
    if (ev && ev.preventDefault) ev.preventDefault();
    if (state.checkout.submitting || state.cart.length === 0) return;

    const getVal = (id) => String(((document.getElementById(id) || {}).value) || '').trim();
    const nama = getVal('co-nama');
    const wa = normPhone(getVal('co-wa'));
    const email = getVal('co-email');
    const alamat = getVal('co-alamat');
    const kota = getVal('co-kota');
    const catatan = getVal('co-catatan');

    const totals = getCartTotals();
    if (!nama || !wa) {
      showToast('Nama lengkap dan No. WhatsApp wajib diisi.', 'warning');
      return;
    }
    if (totals.cat === 'Produk Digital' && !email && !wa) {
      showToast('Produk Digital wajib menyertakan Email atau No. WhatsApp pengiriman.', 'warning');
      return;
    }
    if (totals.metodePengiriman === 'KURIR_LOKAL') {
      const check = calculateLocalCourierFee(state.checkout.distanceKm);
      if (!check.allowed) {
        showToast(check.reason, 'error');
        return;
      }
      if (!alamat) {
        showToast('Alamat lengkap wajib diisi untuk pengiriman kurir lokal.', 'warning');
        return;
      }
    }
    if (totals.metodePengiriman === 'EKSPEDISI') {
      if (!alamat || !kota) {
        showToast('Alamat dan Kota Tujuan wajib diisi untuk ekspedisi.', 'warning');
        return;
      }
      if (!state.checkout.expQuotes.length) {
        showToast('Klik "Cek Ongkir Ekspedisi" terlebih dahulu.', 'warning');
        return;
      }
    }

    state.profile = { ...state.profile, nama, wa, email, alamat, kota };
    lsSet(LS.PROFILE, state.profile);

    // SIMULASI CHECKOUT AMAN UNTUK ITEM DUMMY (TIDAK MENGOTORI GOOGLE SHEETS)
    const hasDummyItem = state.cart.some((c) => c.is_dummy);
    if (hasDummyItem) {
      const prvOrderId = 'PRV-' + Date.now().toString().slice(-6) + '-' + Math.floor(100 + Math.random() * 900);
      const orderSummary = {
        order_id: prvOrderId,
        is_dummy: true,
        kategori_order: totals.cat,
        total_bayar: totals.totalBayar,
        ongkir_nominal: totals.ongkir,
        status_order: 'Menunggu Bayar',
        lock_expires_at: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
        rekening_transfer: state.config.REKENING_TRANSFER || 'Simulasi Preview I10-Store',
        created_at: new Date().toISOString(),
        items: state.cart.map((c) => ({
          product_id: c.product_id,
          sku_id: c.sku_id,
          nama_produk: c.nama_produk,
          nama_varian: c.nama_varian,
          qty: c.qty,
          subtotal: c.harga_jual * c.qty
        }))
      };
      state.myOrders = [orderSummary, ...state.myOrders.filter((o) => o.order_id !== orderSummary.order_id)].slice(0, 20);
      lsSet(LS.ORDERS, state.myOrders);
      updateActiveOrdersBadges();
      state.cart = [];
      saveCart();
      state.activePaymentOrder = orderSummary;
      openPaymentModal(orderSummary);
      showToast(`Simulasi order Preview (${prvOrderId}) dibuat lokal tanpa menyentuh database!`, 'info');
      return;
    }

    let idemKey = localStorage.getItem(LS.IDEM);
    if (!idemKey) {
      idemKey = 'I10-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8).toUpperCase();
      localStorage.setItem(LS.IDEM, idemKey);
    }

    state.checkout.submitting = true;
    renderCartModal();

    try {
      const custCoordsStr = (state.foodLocation.lat && state.foodLocation.lng)
        ? `${state.foodLocation.lat},${state.foodLocation.lng}`
        : ((state.profile.lat && state.profile.lng) ? `${state.profile.lat},${state.profile.lng}` : '');
      const payload = {
        action: 'createOrderStore',
        idempotency_key: idemKey,
        id_pelanggan: state.customer ? state.customer.id_pelanggan : '',
        customer_nama: nama,
        customer_wa: wa,
        customer_alamat: totals.cat === 'Produk Digital' ? (`Digital Delivery: ${email || wa}`) : alamat,
        customer_kota: kota || (totals.cat === 'Produk Digital' ? 'Digital' : 'Lokal'),
        customer_coords: custCoordsStr,
        is_luar_kota: Boolean(state.foodLocation.isLuarKota),
        metode_pengiriman: totals.metodePengiriman,
        metode_kirim: totals.metodePengiriman,
        kurir_nama: totals.kurirNama,
        kurir_layanan: totals.kurirLayanan,
        ongkir_nominal: totals.ongkir,
        metode_bayar: 'QRIS',
        catatan_customer: [catatan, email ? `Email: ${email}` : ''].filter(Boolean).join(' | '),
        items: state.cart.map((c) => ({ sku_id: c.sku_id, qty: c.qty, catatan_item: c.catatan_item || '' }))
      };

      const res = await apiPost(payload);
      localStorage.removeItem(LS.IDEM);

      const orderSummary = {
        order_id: res.order_id,
        kategori_order: res.kategori_order || totals.cat,
        total_bayar: Number(res.total_bayar) || totals.totalBayar,
        ongkir_nominal: Number(res.ongkir_nominal) || totals.ongkir,
        status_order: res.status_order || 'Menunggu Bayar',
        lock_expires_at: res.lock_expires_at || '',
        rekening_transfer: res.rekening_transfer || state.config.REKENING_TRANSFER || '',
        created_at: new Date().toISOString()
      };

      // Simpan ke riwayat order lokal
      state.myOrders = [orderSummary, ...state.myOrders.filter((o) => o.order_id !== orderSummary.order_id)].slice(0, 20);
      lsSet(LS.ORDERS, state.myOrders);
      updateActiveOrdersBadges();

      state.cart = [];
      saveCart();
      state.activePaymentOrder = orderSummary;
      state.checkout.submitting = false;
      openPaymentModal(orderSummary);
      showToast('Pesanan berhasil dibuat! Stok terkunci sementara untuk Anda.', 'success');
    } catch (e) {
      state.checkout.submitting = false;
      showToast(e.message || 'Checkout gagal diproses.', 'error');
      renderCartModal();
    }
  }

  /* ==================== QRIS PAYMENT & PROOF UPLOAD ==================== */

  function openPaymentModal(orderObj) {
    state.activePaymentOrder = orderObj;
    const root = document.getElementById('store-modal-root');
    if (!root) return;

    const isDummyOrd = Boolean(orderObj.is_dummy || isDummyOrderId(orderObj.order_id));
    const qrisResult = global.I10Qris.convertStaticToDynamic(getEffectiveQrisPayload(orderObj), orderObj.total_bayar);

    root.innerHTML = `
      <div class="w-full max-w-md bg-white rounded-t-3xl sm:rounded-3xl shadow-2xl overflow-hidden max-h-[92vh] flex flex-col">
        <div class="i10-grad text-white p-4 flex items-center justify-between border-b-2 i10-gold-border">
          <div>
            <div class="text-[10px] font-black text-[#FFD700] tracking-wider uppercase">Pembayaran Pesanan</div>
            <div class="text-sm font-black font-mono">${esc(orderObj.order_id)}</div>
          </div>
          <button type="button" onclick="window.I10Store.closeModal()" class="w-8 h-8 rounded-xl bg-white/15 hover:bg-white/25 flex items-center justify-center cursor-pointer"><i class="fas fa-times"></i></button>
        </div>

        <div class="p-4 sm:p-5 overflow-y-auto space-y-4">
          <div class="rounded-2xl p-3.5 text-center border-2 i10-gold-border i10-grad text-white shadow-md">
            <div class="text-[10px] font-black text-[#FFD700] uppercase">Total Bayar Tepat</div>
            <div class="text-2xl font-black mt-0.5">${esc(rp(orderObj.total_bayar))}</div>
            <div id="pay-countdown" class="text-[11px] font-bold text-amber-200 mt-1">Batas waktu kunci stok aktif</div>
          </div>

          ${qrisResult.ok ? `
            <div class="rounded-3xl p-4 text-center space-y-3 border-2 border-[#FFD700] bg-gradient-to-b from-[#800000]/5 to-[#000080]/5">
              <div class="text-xs font-black text-[#800000] uppercase"><i class="fas fa-qrcode mr-1"></i>QRIS Dinamis Otomatis (Nominal Terkunci)</div>
              <div class="inline-block p-3 bg-white rounded-2xl border-2 border-[#800000] shadow-sm">
                <div id="i10-qris-canvas-wrap" class="flex items-center justify-center"></div>
              </div>
              <div class="text-[11px] font-bold text-slate-600">Merchant: <span class="text-slate-900">${esc(qrisResult.merchantName)}</span></div>
              <button type="button" onclick="window.I10Store.downloadQris()" class="w-full py-2.5 rounded-xl i10-bg-accent text-[#000080] text-xs font-black shadow cursor-pointer flex items-center justify-center gap-2">
                <i class="fas fa-download"></i><span>Download PNG QRIS</span>
              </button>
            </div>
          ` : `
            <div class="rounded-2xl p-3.5 bg-amber-50 border border-amber-200 text-xs text-amber-900 space-y-1">
              <div class="font-extrabold"><i class="fas fa-building-columns mr-1"></i>Transfer Manual / Rekening Toko</div>
              <div class="font-bold text-sm text-[#000080]">${esc(orderObj.rekening_transfer || state.config.REKENING_TRANSFER || 'Hubungi Admin via Chat Toko')}</div>
              <div class="text-[10px] text-amber-700">${esc(qrisResult.error)}</div>
            </div>
          `}

          ${isDummyOrd ? `
            <div class="rounded-2xl p-3.5 bg-emerald-50 border-2 border-emerald-300 space-y-2 text-center">
              <div class="text-xs font-black text-emerald-800"><i class="fas fa-flask mr-1"></i>Mode Simulasi Preview (Order Lokal)</div>
              <p class="text-[11px] text-emerald-700">Pesanan contoh ini tidak dikirim ke Google Sheets. Klik tombol di bawah untuk menguji alur lunas hingga memberi ulasan.</p>
              <button type="button" onclick="window.I10Store.simulateDummyOrderPaid('${esc(orderObj.order_id)}')" class="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black shadow cursor-pointer">
                <i class="fas fa-circle-check mr-1.5"></i>Simulasikan Bayar Lunas
              </button>
            </div>
          ` : `
            <div class="rounded-2xl p-4 bg-slate-50 border border-slate-200 space-y-3">
              <div class="text-xs font-black text-[#000080]"><i class="fas fa-receipt text-[#800000] mr-1.5"></i>Upload Bukti Pembayaran (Auto-Kompres &lt; 150 KB)</div>
              <input type="file" id="proof-file-input" accept="image/*" class="w-full text-xs file:mr-3 file:py-2 file:px-3 file:rounded-xl file:border-0 file:text-xs file:font-extrabold file:bg-[#800000] file:text-[#FFD700] cursor-pointer" />
              <div id="proof-status-note" class="text-[11px] text-slate-500">Pilih foto/screenshot bukti bayar, lalu klik Kirim Bukti.</div>
              <button type="button" id="btn-upload-proof" onclick="window.I10Store.uploadProof('${esc(orderObj.order_id)}')" class="w-full py-2.5 rounded-xl i10-grad text-white text-xs font-black border border-[#FFD700] shadow cursor-pointer">
                <i class="fas fa-cloud-arrow-up text-[#FFD700] mr-1.5"></i>Kirim Bukti Pembayaran
              </button>
            </div>
          `}

          <button type="button" onclick="window.I10Store.trackSpecificOrder('${esc(orderObj.order_id)}')" class="w-full py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-extrabold cursor-pointer">
            Lihat Status Pelacakan Pesanan &rarr;
          </button>
        </div>
      </div>
    `;
    root.classList.remove('hidden');
    renderFloatingFoodBar();

    if (qrisResult.ok) {
      setTimeout(() => {
        const el = document.getElementById('i10-qris-canvas-wrap');
        global.I10Qris.renderQrToElement(el, qrisResult.payload, 210);
      }, 30);
    }
    startCountdown(orderObj.lock_expires_at, 'pay-countdown');
  }

  function downloadQris() {
    const ord = state.activePaymentOrder;
    if (!ord) return;
    const el = document.getElementById('i10-qris-canvas-wrap');
    const qRes = global.I10Qris.convertStaticToDynamic(getEffectiveQrisPayload(ord), ord.total_bayar);
    const ok = global.I10Qris.downloadBrandedQrisPng({
      containerEl: el,
      orderId: ord.order_id,
      amountLabel: rp(ord.total_bayar),
      merchantName: qRes.merchantName || state.config.NAMA_USAHA || 'I10 STORE MQ12',
      primary: state.theme.primary,
      secondary: state.theme.secondary,
      accent: state.theme.accent
    });
    if (ok) showToast('PNG QRIS berhasil diunduh!', 'success');
    else showToast('Gagal membuat gambar PNG QRIS.', 'error');
  }

  async function uploadProof(orderId, inputId) {
    const inp = document.getElementById(inputId || 'proof-file-input');
    const file = inp && inp.files && inp.files[0];
    if (!file) {
      showToast('Pilih gambar bukti pembayaran terlebih dahulu.', 'warning');
      return;
    }
    const noteEl = document.getElementById('proof-status-note');
    const btn = document.getElementById('btn-upload-proof');
    if (btn) btn.disabled = true;
    if (noteEl) noteEl.textContent = 'Mengompresi gambar via Canvas (< 150 KB)...';

    try {
      const comp = await compressImageFile(file, 900, 0.68, 150 * 1024);
      if (noteEl) noteEl.textContent = `Mengunggah bukti (${comp.sizeKb} KB, ${comp.width}x${comp.height}px)...`;

      await apiPost({
        action: 'uploadPaymentProof',
        order_id: orderId,
        id_order: orderId,
        image_base64: comp.dataUrl,
        file_base64: comp.dataUrl,
        mime_type: 'image/jpeg',
        file_name: `BUKTI_${orderId}.jpg`
      });

      showToast('Bukti pembayaran terkirim! Status berubah ke Menunggu Verifikasi.', 'success');
      closeModal();
      trackSpecificOrder(orderId);
    } catch (e) {
      showToast(e.message || 'Gagal mengunggah bukti pembayaran.', 'error');
      if (noteEl) noteEl.textContent = e.message || 'Upload gagal.';
      if (btn) btn.disabled = false;
    }
  }

  /* ==================== TRACK ORDER (6 STATUS LIVE) ==================== */

  function startCountdown(expiresIso, elementId) {
    clearInterval(state.countdownTimer);
    if (!expiresIso) return;
    const expMs = new Date(expiresIso).getTime();
    if (isNaN(expMs)) return;

    const tick = () => {
      const el = document.getElementById(elementId);
      if (!el) return;
      const diff = Math.max(0, Math.floor((expMs - Date.now()) / 1000));
      if (diff <= 0) {
        el.textContent = 'Waktu kunci stok telah berakhir (Auto-Release).';
        clearInterval(state.countdownTimer);
        return;
      }
      const m = String(Math.floor(diff / 60)).padStart(2, '0');
      const s = String(diff % 60).padStart(2, '0');
      el.innerHTML = `<i class="fas fa-hourglass-half mr-1"></i>Batas bayar: <strong>${m}:${s}</strong>`;
    };
    tick();
    state.countdownTimer = setInterval(tick, 1000);
  }

  async function trackSpecificOrder(orderId) {
    const cleanId = String(orderId || '').trim();
    if (!cleanId) {
      showToast('Masukkan Order ID terlebih dahulu.', 'warning');
      return;
    }
    state.view = 'track';
    state.trackedOrderId = cleanId;
    state.trackedOrderData = null;

    if (state.trackedOrderLiveRef) {
      state.trackedOrderLiveRef.off();
      state.trackedOrderLiveRef = null;
    }
    if (state.trackedOrderPublicRef) {
      state.trackedOrderPublicRef.off();
      state.trackedOrderPublicRef = null;
    }

    // Jika Order Simulasi Preview (PRV-...), muat dari riwayat lokal tanpa memanggil GAS
    if (isDummyOrderId(cleanId)) {
      const localPrv = state.myOrders.find((o) => o.order_id === cleanId);
      state.trackedOrderData = localPrv ? Object.assign({}, localPrv) : null;
      renderMain();
      if (!localPrv) showToast('Simulasi order preview tidak ditemukan di perangkat ini.', 'warning');
      return;
    }

    renderMain();

    // 1. Live Firebase listener (/orders_live & /public/orders_status)
    if (db) {
      state.trackedOrderLiveRef = db.ref('usaha_mq12/orders_live/' + fbSafeKey(cleanId));
      state.trackedOrderLiveRef.on('value', (snap) => {
        const live = snap.val();
        if (live && typeof live === 'object') {
          state.trackedOrderData = Object.assign({}, state.trackedOrderData || {}, live);
          const idx = state.myOrders.findIndex((o) => o.order_id === cleanId);
          if (idx !== -1 && live.status_order) {
            state.myOrders[idx].status_order = live.status_order;
            lsSet(LS.ORDERS, state.myOrders);
            updateActiveOrdersBadges();
          }
          renderMain();
        }
      });
      state.trackedOrderPublicRef = db.ref('usaha_mq12/public/orders_status/' + fbSafeKey(cleanId));
      state.trackedOrderPublicRef.on('value', (snap) => {
        const stNode = snap.val();
        if (stNode && stNode.status) {
          state.trackedOrderData = Object.assign({}, state.trackedOrderData || { order_id: cleanId }, { status_order: stNode.status });
          const idx = state.myOrders.findIndex((o) => o.order_id === cleanId);
          if (idx !== -1) {
            state.myOrders[idx].status_order = stNode.status;
            lsSet(LS.ORDERS, state.myOrders);
            updateActiveOrdersBadges();
          }
          renderMain();
        }
      });
    }

    // 2. Fallback / Detail lengkap dari GAS trackOrder
    try {
      const res = await apiGet({ action: 'trackOrder', order_id: cleanId });
      if (res.order) {
        state.trackedOrderData = Object.assign({}, res.order, state.trackedOrderData || {}, {
          items: res.order.items || [],
          alasan_penolakan: res.order.alasan_penolakan || (state.trackedOrderData && state.trackedOrderData.alasan_penolakan) || ''
        });
        const idx = state.myOrders.findIndex((o) => o.order_id === cleanId);
        if (idx !== -1 && res.order.status_order) {
          state.myOrders[idx].status_order = res.order.status_order;
          lsSet(LS.ORDERS, state.myOrders);
          updateActiveOrdersBadges();
        }
        renderMain();
      }
    } catch (e) {
      if (!state.trackedOrderData) showToast(e.message || 'Order tidak ditemukan.', 'error');
    }
  }

  function hydrateTrackedOrderWidgets() {
    const d = state.trackedOrderData;
    if (!d) return;
    if (d.status_order === 'Menunggu Bayar') {
      startCountdown(d.lock_expires_at, 'track-countdown');
      const qrWrap = document.getElementById('track-inline-qris');
      const effPayload = getEffectiveQrisPayload(d);
      if (qrWrap && effPayload) {
        const qRes = global.I10Qris.convertStaticToDynamic(effPayload, d.total_bayar);
        if (qRes.ok) {
          setTimeout(() => global.I10Qris.renderQrToElement(qrWrap, qRes.payload, 180), 30);
        }
      }
    }
  }

  function downloadTrackedQris() {
    const d = state.trackedOrderData;
    if (!d) return;
    const el = document.getElementById('track-inline-qris');
    const qRes = global.I10Qris.convertStaticToDynamic(getEffectiveQrisPayload(d), d.total_bayar);
    const ok = global.I10Qris.downloadBrandedQrisPng({
      containerEl: el,
      orderId: d.order_id,
      amountLabel: rp(d.total_bayar),
      merchantName: qRes.merchantName || state.config.NAMA_USAHA || 'I10 STORE MQ12',
      primary: state.theme.primary,
      secondary: state.theme.secondary,
      accent: state.theme.accent
    });
    if (ok) showToast('PNG QRIS berhasil diunduh!', 'success');
    else showToast('Gagal membuat PNG QRIS.', 'error');
  }

  /* ==================== CHAT TOKO PER KATEGORI ==================== */

  function bindChatStream() {
    if (state.chatRef) { state.chatRef.off(); state.chatRef = null; }
    const wa = normPhone(state.profile.wa);
    if (!db || !wa) {
      state.chatMessages = [];
      return;
    }
    const catKey = fbSafeKey(state.chatCategory);
    state.chatRef = db.ref(`usaha_mq12/chats/${catKey}/${wa}/messages`);
    state.chatRef.limitToLast(60).on('value', (snap) => {
      const val = snap.val() || {};
      state.chatMessages = Object.keys(val)
        .map((id) => ({ id, ...val[id] }))
        .sort((a, b) => (a.ts || 0) - (b.ts || 0));
      if (state.view === 'chat') {
        renderMain();
        setTimeout(() => {
          const box = document.getElementById('chat-messages-box');
          if (box) box.scrollTop = box.scrollHeight;
        }, 40);
      }
    });
  }

  function setChatCategory(cat) {
    state.chatCategory = cat;
    lsSet(LS.CHAT_CAT, cat);
    bindChatStream();
    renderMain();
  }

  function saveChatIdentity(ev) {
    if (ev && ev.preventDefault) ev.preventDefault();
    const nama = String(((document.getElementById('chat-id-nama') || {}).value) || '').trim();
    const wa = normPhone(((document.getElementById('chat-id-wa') || {}).value) || '');
    if (!nama || !wa) {
      showToast('Isi Nama dan Nomor WhatsApp untuk memulai Chat Toko.', 'warning');
      return;
    }
    state.profile.nama = nama;
    state.profile.wa = wa;
    lsSet(LS.PROFILE, state.profile);
    bindChatStream();
    renderMain();
  }

  async function sendChatText(ev) {
    if (ev && ev.preventDefault) ev.preventDefault();
    const inp = document.getElementById('chat-text-input');
    const text = inp ? inp.value.trim() : '';
    const wa = normPhone(state.profile.wa);
    if (!text || !wa || !db) return;

    const catKey = fbSafeKey(state.chatCategory);
    const metaRef = db.ref(`usaha_mq12/chats/${catKey}/${wa}`);
    const now = Date.now();
    await metaRef.child('messages').push({
      sender: 'customer',
      sender_name: state.profile.nama || wa,
      text: text,
      photo_url: '',
      ts: now
    });
    await metaRef.update({
      customer_nama: state.profile.nama || wa,
      customer_wa: wa,
      kategori: state.chatCategory,
      last_message: text,
      last_ts: now,
      unread_admin: true
    });
    if (inp) inp.value = '';
  }

  async function sendChatPhoto(inputEl) {
    const file = inputEl && inputEl.files && inputEl.files[0];
    const wa = normPhone(state.profile.wa);
    if (!file || !wa || !db) return;
    state.chatSending = true;
    showToast('Mengompres & mengunggah foto chat...', 'info');
    try {
      const comp = await compressImageFile(file, 900, 0.68, 150 * 1024);
      const res = await apiPost({
        action: 'uploadChatPhoto',
        image_base64: comp.dataUrl,
        file_base64: comp.dataUrl,
        mime_type: 'image/jpeg',
        file_name: `CHAT_${wa}_${Date.now()}.jpg`
      });
      const catKey = fbSafeKey(state.chatCategory);
      const metaRef = db.ref(`usaha_mq12/chats/${catKey}/${wa}`);
      const now = Date.now();
      await metaRef.child('messages').push({
        sender: 'customer',
        sender_name: state.profile.nama || wa,
        text: '[Foto Lampiran]',
        photo_url: res.foto_chat_url,
        ts: now
      });
      await metaRef.update({
        customer_nama: state.profile.nama || wa,
        customer_wa: wa,
        kategori: state.chatCategory,
        last_message: '📷 Foto',
        last_ts: now,
        unread_admin: true
      });
      showToast('Foto chat terkirim!', 'success');
    } catch (e) {
      showToast(e.message || 'Gagal kirim foto.', 'error');
    }
    state.chatSending = false;
    inputEl.value = '';
  }

  /* ==================== RENDERERS ==================== */

  function openView(v) {
    closeNotifDropdown();
    state.view = v;
    if (v === 'chat') bindChatStream();
    if (v === 'track' && !state.trackedOrderId && state.myOrders[0]) {
      trackSpecificOrder(state.myOrders[0].order_id);
      return;
    }
    renderMain();
    renderFloatingFoodBar();
  }

  function goHome() {
    closeNotifDropdown();
    closeModal();
    state.view = 'catalog';
    renderMain();
    renderFloatingFoodBar();
  }

  function openMobileAccount() {
    closeNotifDropdown();
    if (state.customer && state.customer.id_pelanggan) openAccountSettingsModal();
    else openAuthModal('login');
  }

  function closeModal() {
    clearInterval(state.countdownTimer);
    clearAccountOtpTimer();
    clearAuthOtpTimer();
    closeNotifDropdown();
    const root = document.getElementById('store-modal-root');
    if (root) { root.innerHTML = ''; root.classList.add('hidden'); }
    renderFloatingFoodBar();
  }

  function openCartModal() {
    closeNotifDropdown();
    renderCartModal();
    const root = document.getElementById('store-modal-root');
    if (root) root.classList.remove('hidden');
    renderFloatingFoodBar();
  }

  function renderCartModal() {
    const root = document.getElementById('store-modal-root');
    if (!root) return;
    if (state.cart.length === 0) {
      root.innerHTML = `
        <div class="w-full max-w-md bg-white rounded-t-3xl sm:rounded-3xl p-6 text-center space-y-3 shadow-2xl">
          <div class="w-14 h-14 rounded-2xl mx-auto i10-grad text-[#FFD700] flex items-center justify-center text-2xl"><i class="fas fa-cart-shopping"></i></div>
          <h3 class="text-base font-black text-[#000080]">Keranjang Masih Kosong</h3>
          <p class="text-xs text-slate-500">Pilih produk dari kategori Jasa, Makanan, Fashion, atau Produk Digital.</p>
          <button type="button" onclick="window.I10Store.closeModal()" class="px-6 py-2.5 rounded-xl i10-grad text-white text-xs font-black cursor-pointer">Mulai Belanja</button>
        </div>`;
      return;
    }

    const t = getCartTotals();
    const dm = state.checkout.deliveryMethod;

    let deliverySection = '';
    if (t.cat === 'Produk Digital') {
      deliverySection = `
        <div class="rounded-2xl p-3 bg-indigo-50 border border-indigo-200 text-xs text-indigo-900 space-y-2">
          <div class="font-extrabold"><i class="fas fa-bolt text-indigo-600 mr-1"></i>Pengiriman Produk Digital — Ongkir Rp 0</div>
          <input type="email" id="co-email" value="${esc(state.profile.email)}" placeholder="Email tujuan pengiriman (wajib jika tanpa WA)" class="w-full px-3 py-2 rounded-xl bg-white border border-indigo-200 text-xs font-bold" />
        </div>`;
    } else {
      const opt1Label = t.cat === 'Jasa' ? 'Antar Sendiri (Rp 0)' : 'Ambil Sendiri (Rp 0)';
      const opt2Label = t.cat === 'Jasa' ? 'Jemput Kurir (Tarif Jarak)' : 'Kurir Lokal (OSRM / Jarak)';
      deliverySection = `
        <div class="space-y-2.5">
          <label class="block text-[11px] font-extrabold uppercase text-[#000080]">Metode Pengiriman (${esc(getCategoryDisplayName(t.cat))})</label>
          <div class="grid grid-cols-${t.cat === 'Fashion' ? '3' : '2'} gap-2">
            <button type="button" onclick="window.I10Store.setDeliveryMethod('AMBIL_SENDIRI')" class="p-2.5 rounded-xl border text-[11px] font-extrabold cursor-pointer ${dm === 'AMBIL_SENDIRI' ? 'border-[#800000] bg-[#800000]/10 text-[#800000]' : 'border-slate-200 text-slate-600'}">${opt1Label}</button>
            <button type="button" onclick="window.I10Store.setDeliveryMethod('KURIR_LOKAL')" class="p-2.5 rounded-xl border text-[11px] font-extrabold cursor-pointer ${dm === 'KURIR_LOKAL' ? 'border-[#800000] bg-[#800000]/10 text-[#800000]' : 'border-slate-200 text-slate-600'}">${opt2Label}</button>
            ${t.cat === 'Fashion' ? `<button type="button" onclick="window.I10Store.setDeliveryMethod('EKSPEDISI')" class="p-2.5 rounded-xl border text-[11px] font-extrabold cursor-pointer ${dm === 'EKSPEDISI' ? 'border-[#000080] bg-[#000080]/10 text-[#000080]' : 'border-slate-200 text-slate-600'}">Ekspedisi Luar Kota</button>` : ''}
          </div>

          ${dm === 'KURIR_LOKAL' ? `
            <div class="rounded-2xl p-3 bg-amber-50/70 border border-amber-200 space-y-2 text-xs">
              <div class="flex items-center justify-between gap-2">
                <span class="font-extrabold text-amber-950"><i class="fas fa-location-dot text-[#800000] mr-1"></i>Hitung Jarak Kurir Lokal</span>
                <button type="button" onclick="window.I10Store.detectGpsForShipping()" class="px-2.5 py-1 rounded-lg i10-grad text-[#FFD700] text-[10px] font-black cursor-pointer"><i class="fas fa-crosshairs mr-1"></i>Pakai GPS</button>
              </div>
              <div class="text-[11px] font-bold text-slate-700">
                Jarak terukur: <strong>${state.checkout.distanceKm || 0} km</strong> ${state.checkout.distanceSource ? `(${esc(state.checkout.distanceSource)})` : ''} &bull; Ongkir: <strong class="text-[#800000]">${esc(rp(t.ongkir))}</strong>
              </div>
              <div class="text-[10px] text-slate-500">Dasar ${state.tarifKurir.dasar_km} km = ${rp(state.tarifKurir.tarif_dasar)}, +${rp(state.tarifKurir.per_km_berikutnya)}/km (maks ${state.tarifKurir.maks_km} km)</div>
            </div>
          ` : ''}

          ${dm === 'EKSPEDISI' ? `
            <div class="rounded-2xl p-3 bg-blue-50/70 border border-blue-200 space-y-2 text-xs">
              <div class="flex items-center justify-between gap-2">
                <span class="font-extrabold text-[#000080]"><i class="fas fa-truck mr-1"></i>Ekspedisi (${t.totalWeight} gram)</span>
                <button type="button" onclick="window.I10Store.fetchExpeditionQuotes()" class="px-2.5 py-1 rounded-lg bg-[#000080] text-[#FFD700] text-[10px] font-black cursor-pointer">${state.checkout.loadingQuotes ? 'Memuat...' : 'Cek Ongkir'}</button>
              </div>
              ${state.checkout.expQuotes.length ? `
                <select onchange="window.I10Store.selectExpeditionQuote(this.value)" class="w-full px-3 py-2 rounded-xl bg-white border border-blue-200 text-xs font-bold">
                  ${state.checkout.expQuotes.map((q, idx) => `<option value="${idx}" ${idx === state.checkout.selectedQuoteIdx ? 'selected' : ''}>${esc(q.kurir_nama)} ${esc(q.layanan)} (${esc(q.etd)}) — ${esc(rp(q.ongkir))}</option>`).join('')}
                </select>
              ` : '<div class="text-[11px] text-slate-500">Isi Kota Tujuan di bawah, lalu klik "Cek Ongkir".</div>'}
            </div>
          ` : ''}
        </div>`;
    }

    root.innerHTML = `
      <form onsubmit="window.I10Store.submitCheckout(event)" class="w-full max-w-lg bg-white rounded-t-3xl sm:rounded-3xl shadow-2xl overflow-hidden max-h-[92vh] flex flex-col">
        <div class="i10-grad text-white p-4 flex items-center justify-between border-b-2 i10-gold-border">
          <div>
            <div class="text-[10px] font-black text-[#FFD700] uppercase">1 CO = 1 Kategori • ${esc(getCategoryDisplayName(t.cat))}</div>
            <h3 class="text-sm font-black">Keranjang &amp; Checkout</h3>
          </div>
          <div class="flex items-center gap-2">
            <button type="button" onclick="window.I10Store.clearCart()" class="px-2.5 py-1 rounded-lg bg-rose-600/80 text-[10px] font-bold cursor-pointer">Kosongkan</button>
            <button type="button" onclick="window.I10Store.closeModal()" class="w-8 h-8 rounded-xl bg-white/15 flex items-center justify-center cursor-pointer"><i class="fas fa-times"></i></button>
          </div>
        </div>

        <div class="p-4 overflow-y-auto space-y-4">
          <div class="space-y-2">
            ${state.cart.map((it) => {
              const cKey = it.cart_key || makeCartKey(it.sku_id, it.catatan_item);
              return `
              <div class="flex items-center justify-between gap-2 p-2.5 rounded-2xl bg-slate-50 border border-slate-200">
                <div class="min-w-0 flex-1">
                  <div class="text-xs font-extrabold text-slate-900 truncate">${esc(it.nama_produk)}</div>
                  <div class="text-[10px] text-slate-500">${esc(it.nama_varian)} &bull; ${esc(rp(it.harga_jual))}${it.nama_lapak ? ` &bull; <span class="font-bold text-[#800000]">${esc(it.nama_lapak)}</span>` : ''}</div>
                  ${it.catatan_item ? `<div class="text-[10px] font-bold text-amber-800 bg-amber-50 border border-amber-200 rounded px-1.5 py-0.5 mt-1 inline-block"><i class="fas fa-pen-to-square mr-1"></i>${esc(it.catatan_item)}</div>` : ''}
                </div>
                <div class="flex items-center gap-1.5 shrink-0">
                  <button type="button" onclick="window.I10Store.updateCartQty('${esc(cKey)}', -1)" class="w-7 h-7 rounded-lg bg-white border border-slate-300 text-xs font-black cursor-pointer">-</button>
                  <span class="w-6 text-center text-xs font-black">${it.qty}</span>
                  <button type="button" onclick="window.I10Store.updateCartQty('${esc(cKey)}', 1)" class="w-7 h-7 rounded-lg i10-bg-primary text-[#FFD700] text-xs font-black cursor-pointer">+</button>
                </div>
              </div>`;
            }).join('')}
          </div>

          ${deliverySection}

          <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <input type="text" id="co-nama" required value="${esc(state.profile.nama)}" placeholder="Nama Lengkap *" class="px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-bold" />
            <input type="tel" id="co-wa" required value="${esc(state.profile.wa)}" placeholder="No. WhatsApp (08...) *" class="px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-bold" />
            ${t.cat !== 'Produk Digital' ? `
              <input type="text" id="co-kota" value="${esc(state.profile.kota)}" placeholder="Kota / Kecamatan" class="px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-bold" />
              <input type="text" id="co-alamat" value="${esc(state.profile.alamat)}" placeholder="Alamat Lengkap" class="px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-bold" />
            ` : ''}
          </div>
          <input type="text" id="co-catatan" value="${esc(state.checkout.catatan)}" placeholder="Catatan pesanan (opsional)" class="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-bold" />

          <div class="rounded-2xl p-3.5 bg-slate-900 text-white space-y-1 text-xs">
            <div class="flex justify-between text-slate-300"><span>Subtotal Produk</span><span class="font-bold">${esc(rp(t.subtotal))}</span></div>
            <div class="flex justify-between text-slate-300"><span>Ongkos Kirim</span><span class="font-bold">${esc(rp(t.ongkir))}</span></div>
            <div class="flex justify-between text-sm font-black text-[#FFD700] pt-1.5 border-t border-white/15"><span>Total Bayar</span><span>${esc(rp(t.totalBayar))}</span></div>
          </div>

          <button type="submit" ${state.checkout.submitting ? 'disabled' : ''} class="w-full py-3 rounded-2xl i10-grad text-white text-xs sm:text-sm font-black border-2 i10-gold-border shadow-lg cursor-pointer">
            <i class="fas ${state.checkout.submitting ? 'fa-spinner fa-spin' : 'fa-lock'} text-[#FFD700] mr-1.5"></i>
            ${state.checkout.submitting ? 'Mengunci Stok & Membuat Pesanan...' : 'Buat Pesanan & Tampilkan QRIS Dinamis'}
          </button>
        </div>
      </form>`;
  }

  function renderCatalogView() {
    const activeCats = CATEGORIES_META.filter((c) => state.visibleCategories[c.key] !== false);
    if (state.activeCategory !== 'ALL' && state.visibleCategories[state.activeCategory] === false) {
      state.activeCategory = 'ALL';
    }
    const symCats = buildSymmetricalCategories(activeCats);
    const q = state.searchQuery.toLowerCase().trim();
    const previewAllowed = isDummyPreviewAllowed();
    const filtered = getEffectiveProducts().filter((p) => {
      if (state.visibleCategories[p.canonical_category] === false) return false;
      if (state.activeCategory !== 'ALL' && p.canonical_category !== state.activeCategory) return false;
      if (q && !(String(p.nama_produk || '').toLowerCase().includes(q) || String(p.deskripsi || '').toLowerCase().includes(q))) return false;
      return true;
    }).slice().sort((a, b) => {
      if (state.sortBy === 'sold') return (Number(b.total_terjual) || 0) - (Number(a.total_terjual) || 0);
      if (state.sortBy === 'price_asc') return (Number(a.harga_mulai) || 0) - (Number(b.harga_mulai) || 0);
      if (state.sortBy === 'price_desc') return (Number(b.harga_mulai) || 0) - (Number(a.harga_mulai) || 0);
      return (Number(b.skor_rekomendasi) || 0) - (Number(a.skor_rekomendasi) || 0);
    });

    const bannerMsg = state.config.ANNOUNCEMENT_BANNER || 'Belanja mudah & berkah di Ekosistem Usaha MQ12!';
    const hoursMsg = state.config.JAM_OPERASIONAL || '08:00 - 21:00 WIB';
    const bannerImg = String(state.config.HERO_BANNER_IMAGE_URL || '').trim();
    const tokoStatus = String(state.config.STATUS_TOKO || 'BUKA').toUpperCase();
    const flowCfg = safeJson(state.config.STORE_FLOW_CONFIG, {}) || {};
    const showHero = flowCfg.show_hero_banner !== false;

    const isFoodCat = state.activeCategory === 'F&B';
    const foodSubCats = isFoodCat
      ? Array.from(new Set(filtered.map((p) => String(p.sub_kategori || '').trim()).filter(Boolean)))
      : [];
    const displayProducts = (isFoodCat && state.foodSubCategory !== 'ALL')
      ? filtered.filter((p) => String(p.sub_kategori || '').trim() === state.foodSubCategory)
      : filtered;

    const foodDistSampleKm = isFoodCat && state.foodLocation.lat
      ? computeFoodDistanceKm(displayProducts[0] && displayProducts[0].lapak_koordinat)
      : 0;
    const foodShipCheck = isFoodCat && state.foodLocation.lat
      ? (state.foodLocation.isLuarKota
        ? { allowed: false, fee: 0, reason: 'Lokasi di luar jangkauan kurir lokal. Dialihkan ke Ambil Sendiri (Rp 0).' }
        : calculateLocalCourierFee(foodDistSampleKm))
      : null;

    return `
      ${previewAllowed ? `
        <div class="rounded-xl px-3.5 py-2 border flex flex-wrap items-center justify-between gap-2 text-[11px] font-bold ${state.hideDummyLocal ? 'bg-slate-100 border-slate-200 text-slate-600' : 'bg-amber-50 border-amber-300 text-amber-950'}">
          <span class="inline-flex items-center gap-2">${svgIcon('flask', 'w-4 h-4 shrink-0 text-[#800000]')}<span>${state.hideDummyLocal ? 'Data Contoh Preview Disembunyikan' : 'Mode Preview Aktif (Menampilkan Data Contoh)'}</span></span>
          <button type="button" onclick="window.I10Store.toggleDummyLocal()" class="px-2.5 py-1 rounded-lg text-[10px] font-extrabold cursor-pointer ${state.hideDummyLocal ? 'store-btn-primary' : 'bg-amber-200 hover:bg-amber-300 text-amber-950'}">
            ${state.hideDummyLocal ? 'Tampilkan Contoh' : 'Sembunyikan Contoh'}
          </button>
        </div>
      ` : ''}

      ${showHero ? `
      <!-- HERO PROMO BANNER RINGKAS -->
      <section class="rounded-2xl p-4 sm:p-5 pb-10 sm:pb-11 text-white shadow-sm i10-grad border-b-2 i10-gold-border relative overflow-hidden">
        ${bannerImg ? `<img src="${esc(bannerImg)}" alt="Promo Banner" onerror="this.remove()" class="absolute inset-0 w-full h-full object-cover opacity-30 pointer-events-none" />` : ''}
        <div class="relative z-10 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div class="min-w-0">
            <div class="flex flex-wrap items-center gap-1.5 mb-1.5">
              <span class="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full store-badge-accent text-[10px] font-extrabold">
                ${svgIcon('bolt', 'w-3.5 h-3.5 shrink-0')}<span>RESMI EKOSISTEM USAHA MQ12</span>
              </span>
              ${tokoStatus !== 'BUKA' ? `<span class="px-2 py-0.5 rounded-full bg-rose-600 text-white text-[10px] font-extrabold">TOKO ${esc(tokoStatus)}</span>` : ''}
            </div>
            <h2 class="text-sm sm:text-lg font-display font-extrabold leading-snug drop-shadow-xs">${esc(bannerMsg)}</h2>
            <div class="text-[11px] opacity-90 mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
              <span class="inline-flex items-center gap-1.5">${svgIcon('clock', 'w-3.5 h-3.5 shrink-0')}<span>${esc(hoursMsg)}</span></span>
              <span class="inline-flex items-center gap-1.5">${svgIcon('shield', 'w-3.5 h-3.5 shrink-0')}<span>Stok Realtime &amp; QRIS Dinamis</span></span>
            </div>
          </div>
          ${state.cart.length > 0 ? `<div class="self-start sm:self-center px-3 py-1.5 rounded-xl bg-white/15 border i10-gold-border text-[11px] font-extrabold shrink-0 tabular-nums" style="color:var(--store-accent)">Keranjang Aktif: ${esc(getCategoryDisplayName(state.cart[0].kategori))} (${state.cart.reduce((a, b) => a + b.qty, 0)} item)</div>` : ''}
        </div>
      </section>
      ` : ''}

      <!-- CATEGORY DOCK UNPINNED (SIMETRIS KIRI-KANAN, ANTI-JITTER) -->
      <div class="relative z-10 w-full flex justify-center px-3 mb-2 ${showHero ? '-mt-7' : 'mt-4'}">
        <div id="floating-cat-dock" class="w-fit max-w-full overflow-x-auto no-scrollbar rounded-full shadow-md border border-black/5 px-4 py-2.5 backdrop-blur-md transition-all duration-300" style="touch-action: pan-x pan-y; background: color-mix(in srgb, var(--store-surface) 94%, transparent)">
          <div class="flex items-center w-max mx-auto gap-2.5 sm:gap-5">
            ${symCats.map((c) => {
              const act = state.activeCategory === c.key;
              const dispLabel = getCategoryDisplayName(c.key);
              return `<button type="button" data-cat-key="${esc(c.key)}" onclick="window.I10Store.setCategory('${esc(c.key)}')" class="flex flex-col items-center gap-1 min-w-[58px] sm:min-w-[66px] cursor-pointer group transition-all duration-200 ease-out active:scale-95">
                <span class="w-10 h-10 sm:w-11 sm:h-11 rounded-full flex items-center justify-center text-sm shadow-xs transition-all duration-200 ease-out ${act ? 'ring-2 scale-105' : 'bg-black/5 store-text-muted group-hover:scale-105'}" style="${act ? 'background-color:var(--store-primary);color:var(--store-accent);--tw-ring-color:var(--store-accent);box-shadow:0 0 0 2px var(--store-accent)' : ''}">
                  <i class="fas ${c.icon}"></i>
                </span>
                <span class="text-[10px] sm:text-[11px] font-extrabold whitespace-nowrap transition-colors duration-200" style="color:${act ? 'var(--store-primary)' : 'var(--store-text-muted)'}">${esc(dispLabel)}</span>
              </button>`;
            }).join('')}
          </div>
        </div>
      </div>

      ${isFoodCat ? `
        <!-- BAR LOKASI ANTAR ALA GOFOOD -->
        <section class="store-surface rounded-2xl p-3.5 shadow-sm border border-black/10 space-y-2.5">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="flex items-center gap-2.5 min-w-0 flex-1">
              <span class="w-8 h-8 rounded-xl i10-grad text-[#FFD700] flex items-center justify-center shrink-0">${svgIcon('pin', 'w-4 h-4 shrink-0')}</span>
              <div class="min-w-0">
                <div class="text-[10px] font-extrabold uppercase store-text-muted">Lokasi Antar Makanan</div>
                <div class="text-xs font-extrabold store-text-main truncate">${state.foodLocation.label ? esc(state.foodLocation.label) : 'Belum dipilih — cek jarak & estimasi ongkir'}</div>
              </div>
            </div>
            <button type="button" onclick="window.I10Store.detectFoodGpsLocation()" ${state.foodLocation.loading ? 'disabled' : ''} class="px-3 py-2 rounded-xl store-btn-primary text-xs font-extrabold shadow-xs inline-flex items-center justify-center gap-2 cursor-pointer shrink-0">
              ${svgIcon('locate', 'w-4 h-4 shrink-0')}<span>${state.foodLocation.loading ? 'Mencari...' : 'Gunakan Lokasi Saya'}</span>
            </button>
          </div>
          <form onsubmit="window.I10Store.searchFoodRegionLocation(event)" class="flex items-center gap-2">
            <input type="text" id="food-region-input" value="${esc(state.foodLocation.label || '')}" placeholder="Ketik Kecamatan / Desa (contoh: Peterongan, Jombang)..." class="flex-1 min-w-0 px-3 py-2 rounded-xl bg-black/[0.03] border border-black/10 text-xs font-medium store-text-main focus:outline-none" />
            <button type="submit" class="shrink-0 px-3.5 py-2 rounded-xl store-btn-secondary text-sm font-bold cursor-pointer">Cek Wilayah</button>
          </form>
          ${foodShipCheck ? `
            <div class="rounded-xl px-3 py-2 text-[11px] font-bold flex flex-wrap items-center justify-between gap-2 ${foodShipCheck.allowed ? 'bg-emerald-50 border border-emerald-200 text-emerald-800' : 'bg-amber-50 border border-amber-300 text-amber-900'}">
              ${foodShipCheck.allowed
                ? `<span class="inline-flex items-center gap-1.5 tabular-nums">${svgIcon('bike', 'w-4 h-4 shrink-0')}<span>Jarak ~<strong>${foodDistSampleKm.toFixed(1)} km</strong> &bull; Est. ${Math.max(15, Math.round(12 + foodDistSampleKm * 3))} mnt &bull; Ongkir awal <strong>${esc(rp(foodShipCheck.fee))}</strong></span></span>`
                : `<span class="inline-flex items-center gap-1.5">${svgIcon('alert', 'w-4 h-4 shrink-0')}<span>${esc(foodShipCheck.reason)}</span></span><span class="px-2 py-0.5 rounded bg-amber-200 text-amber-950 font-extrabold">Ambil Sendiri (Rp 0)</span>`}
            </div>
          ` : ''}
          ${foodSubCats.length > 0 ? `
            <div class="flex items-center gap-1.5 overflow-x-auto no-scrollbar pt-1">
              <button type="button" onclick="window.I10Store.setFoodSubCategory('ALL')" class="px-3 py-1 rounded-full text-[11px] font-extrabold whitespace-nowrap cursor-pointer ${state.foodSubCategory === 'ALL' ? 'store-btn-primary shadow-xs' : 'bg-black/5 store-text-muted'}">Semua Menu</button>
              ${foodSubCats.map((sc) => `<button type="button" onclick="window.I10Store.setFoodSubCategory('${esc(sc)}')" class="px-3 py-1 rounded-full text-[11px] font-extrabold whitespace-nowrap cursor-pointer ${state.foodSubCategory === sc ? 'store-btn-primary shadow-xs' : 'bg-black/5 store-text-muted'}">${esc(sc)}</button>`).join('')}
            </div>
          ` : ''}
        </section>
      ` : ''}

      <!-- TOOLBAR RINGKAS DI BAWAH DOCK -->
      <div id="catalog-products-section" class="flex items-center justify-between gap-3 mt-4 px-1">
        <span class="text-[11px] sm:text-xs font-bold store-text-muted">${displayProducts.length} produk tersedia</span>
        <div class="flex items-center gap-1.5">
          <label for="catalog-sort-select" class="text-[11px] font-extrabold i10-text-secondary">Urutkan:</label>
          <select id="catalog-sort-select" onchange="window.I10Store.setSortBy(this.value)" class="px-2.5 py-1.5 rounded-xl store-surface border border-black/15 text-[11px] font-extrabold store-text-main shadow-2xs focus:outline-none">
            <option value="recommended" ${state.sortBy === 'recommended' ? 'selected' : ''}>Paling Direkomendasikan</option>
            <option value="sold" ${state.sortBy === 'sold' ? 'selected' : ''}>Terlaris</option>
            <option value="price_asc" ${state.sortBy === 'price_asc' ? 'selected' : ''}>Harga Termurah</option>
            <option value="price_desc" ${state.sortBy === 'price_desc' ? 'selected' : ''}>Harga Termahal</option>
          </select>
        </div>
      </div>

      <!-- GRID KARTU PRODUK PADAT INFORMASI -->
      ${displayProducts.length === 0 ? `
        <div class="bg-white rounded-xl p-10 text-center shadow-sm border border-gray-100 space-y-2">
          <i class="fas fa-box-open text-3xl text-slate-300"></i>
          <div class="text-sm font-extrabold text-slate-700">Produk tidak ditemukan.</div>
          <p class="text-xs text-slate-500">Coba kata kunci lain atau pilih kategori lainnya.</p>
        </div>
      ` : `
        <div class="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-5 gap-2.5 md:gap-4">
          ${displayProducts.map((p) => {
            const variants = p.variants || [];
            const firstVar = variants[0] || { sku_id: '', nama_varian: 'Reguler', harga_jual: p.harga_mulai || 0, stok_tersedia: 0, berat_gram: p.berat_gram_default || 0 };
            const totalLiveStok = variants.length > 0
              ? variants.reduce((sum, v) => sum + getLiveStock(v.sku_id, v.stok_tersedia), 0)
              : getLiveStock(firstVar.sku_id, firstVar.stok_tersedia);
            const catMeta = CATEGORIES_META.find((m) => m.key === p.canonical_category) || CATEGORIES_META[2];
            const isVariantProduct = p.canonical_category === 'Fashion' || variants.length > 1;
            const weightGr = Number(firstVar.berat_gram || p.berat_gram_default || 0);
            const isFoodItem = p.canonical_category === 'F&B';
            const foodQtyInCart = isFoodItem ? getTotalCartQtyForSku(firstVar.sku_id) : 0;
            const foodItemDistKm = isFoodItem && state.foodLocation.lat ? computeFoodDistanceKm(p.lapak_koordinat) : 0;
            const lapakClosed = isFoodItem && p.lapak_is_buka === false;

            // Badge kontekstual kategori
            let ctxBadgeHtml = '';
            if (isFoodItem) {
              ctxBadgeHtml = lapakClosed
                ? '<span class="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-extrabold bg-slate-200 text-slate-700">Kedai Tutup</span>'
                : (totalLiveStok > 0
                  ? `<span class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-extrabold ${totalLiveStok > 5 ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-amber-50 text-amber-800 border border-amber-200'}">Sisa ${totalLiveStok} Porsi</span>`
                  : '<span class="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-extrabold bg-rose-50 text-rose-700 border border-rose-200">Habis</span>');
            } else if (p.canonical_category === 'Fashion') {
              ctxBadgeHtml = `<span class="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-extrabold bg-indigo-50 text-[#000080] border border-indigo-200">Pilih Varian &bull; ${weightGr} gr</span>`;
            } else if (p.canonical_category === 'Jasa') {
              ctxBadgeHtml = totalLiveStok > 0
                ? `<span class="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-extrabold bg-emerald-50 text-emerald-700 border border-emerald-200">Tersedia ${totalLiveStok} Slot</span>`
                : '<span class="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-extrabold bg-rose-50 text-rose-700 border border-rose-200">Slot Penuh</span>';
            } else {
              ctxBadgeHtml = '<span class="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-extrabold bg-amber-50 text-[#D97706] border border-amber-200">Instan &bull; Gratis Ongkir</span>';
            }

            const ratingCount = Math.max(0, Number(p.rating_count) || 0);
            const ratingAvg = Number(p.rating_avg) || 0;
            const soldLabel = formatTerjualKategori(p.canonical_category, p.total_terjual);
            const ratingBadgeHtml = ratingCount > 0
              ? `<span class="inline-flex items-center gap-1 text-[10px] font-extrabold text-amber-700 tabular-nums">${svgIcon('star', 'w-3 h-3 shrink-0 fill-amber-400 text-amber-500')}<span>${ratingAvg.toFixed(1)}</span> <span class="text-slate-400 font-bold">(${ratingCount})</span></span>`
              : '<span class="inline-flex items-center px-1.5 py-0.5 rounded bg-blue-50 text-[#000080] text-[9px] font-extrabold border border-blue-100">Produk Baru</span>';

            return `
              <article class="store-surface rounded-xl shadow-sm border border-black/5 hover:shadow-md transition-shadow overflow-hidden flex flex-col justify-between">
                <div>
                  <div onclick="window.I10Store.openProductDetail('${esc(p.product_id)}')" class="relative aspect-square bg-black/5 overflow-hidden cursor-pointer">
                    ${p.foto_url
                      ? `<img src="${esc(p.foto_url)}" alt="${esc(p.nama_produk)}" data-fb-icon="${esc(catMeta.icon)}" data-fb-name="${esc(p.nama_produk)}" onerror="window.I10Store.onImgErr(this)" class="w-full h-full object-cover" loading="lazy" />`
                      : buildFallbackThumbHtml(catMeta.icon, p.nama_produk)}
                    <span class="absolute top-1.5 left-1.5 px-2 py-0.5 rounded-md text-[9px] font-extrabold store-btn-secondary shadow-xs">${esc(getCategoryDisplayName(p.canonical_category))}</span>
                    ${p.is_dummy ? '<span class="absolute top-1.5 right-1.5 px-1.5 py-0.5 rounded-md text-[9px] font-extrabold bg-amber-400/95 text-[#000080] shadow-xs">Preview</span>' : ''}
                  </div>
                  <div onclick="window.I10Store.openProductDetail('${esc(p.product_id)}')" class="p-2.5 space-y-1.5 cursor-pointer">
                    ${isFoodItem ? `<div class="text-[10px] font-extrabold text-[#800000] inline-flex items-center gap-1 max-w-full truncate">${svgIcon('store', 'w-3 h-3 shrink-0')}<span class="truncate">${esc(p.nama_lapak || 'Toko Resmi MQ12')}${foodItemDistKm > 0 ? ` • ${foodItemDistKm.toFixed(1)} km` : ''}</span></div>` : ''}
                    <h3 class="text-xs font-bold store-text-main line-clamp-2 leading-snug min-h-[32px]">${esc(p.nama_produk)}</h3>
                    <div class="text-sm font-extrabold store-price tabular-nums">${esc(rp(p.harga_mulai || firstVar.harga_jual))}</div>
                    <div class="flex flex-wrap items-center justify-between gap-1">
                      ${ratingBadgeHtml}
                      <span class="text-[10px] font-medium store-text-muted tabular-nums">${esc(soldLabel)}</span>
                    </div>
                    <div class="tabular-nums">${ctxBadgeHtml}</div>
                  </div>
                </div>
                <div class="px-2.5 pb-2.5 pt-1">
                  ${isVariantProduct ? `
                    <button type="button" ${totalLiveStok <= 0 ? 'disabled' : ''} onclick="window.I10Store.openVariantSheet('${esc(p.product_id)}')" class="w-full py-2 rounded-lg text-[11px] font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-all ${totalLiveStok > 0 ? 'store-btn-secondary hover:opacity-95' : 'bg-gray-200 text-gray-400 cursor-not-allowed'}">
                      ${svgIcon('sliders', 'w-3.5 h-3.5 shrink-0')}<span>${totalLiveStok > 0 ? 'Pilih Varian' : 'Stok Habis'}</span>
                    </button>
                  ` : (isFoodItem && foodQtyInCart > 0 && !lapakClosed ? `
                    <div class="space-y-1.5">
                      <div class="flex items-center justify-between gap-1 bg-black/[0.04] rounded-lg p-1">
                        <button type="button" onclick="window.I10Store.updateCartQty('${esc(firstVar.sku_id)}', -1)" class="w-7 h-7 rounded-md bg-white border border-slate-300 text-xs font-extrabold cursor-pointer">-</button>
                        <span class="text-xs font-extrabold store-text-main tabular-nums">${foodQtyInCart}</span>
                        <button type="button" onclick="window.I10Store.addToCart('${esc(p.product_id)}')" class="w-7 h-7 rounded-md store-btn-primary text-xs font-extrabold cursor-pointer">+</button>
                      </div>
                      <button type="button" onclick="window.I10Store.promptFoodItemNote('${esc(p.product_id)}')" class="w-full py-1.5 rounded-md border border-amber-300 bg-amber-50 hover:bg-amber-100 text-[10px] font-extrabold text-amber-900 inline-flex items-center justify-center gap-1.5 cursor-pointer">${svgIcon('note', 'w-3.5 h-3.5 shrink-0')}<span>Catatan</span></button>
                    </div>
                  ` : `
                    <button type="button" ${(totalLiveStok <= 0 || lapakClosed) ? 'disabled' : ''} onclick="window.I10Store.addToCart('${esc(p.product_id)}')" class="w-full py-2 rounded-lg text-[11px] font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-all ${(totalLiveStok > 0 && !lapakClosed) ? 'store-btn-primary hover:opacity-95' : 'bg-gray-200 text-gray-400 cursor-not-allowed'}">
                      ${svgIcon('plus', 'w-3.5 h-3.5 shrink-0')}<span>${lapakClosed ? 'Kedai Tutup' : (totalLiveStok > 0 ? (isFoodItem ? 'Tambah' : 'Keranjang') : 'Habis')}</span>
                    </button>
                  `)}
                </div>
              </article>`;
          }).join('')}
        </div>
      `}
    `;
  }

  function renderProductDetailView() {
    const allProds = getEffectiveProducts();
    const prod = allProds.find((p) => p.product_id === state.detail.productId);
    if (!prod) {
      return `<div class="bg-white rounded-xl p-8 text-center shadow-sm border border-gray-100 space-y-3">
        <div class="text-sm font-extrabold text-slate-700">Produk tidak ditemukan.</div>
        <button type="button" onclick="window.I10Store.openView('catalog')" class="px-4 py-2 rounded-xl i10-bg-primary text-[#FFD700] text-xs font-black cursor-pointer">&larr; Kembali ke Katalog</button>
      </div>`;
    }

    const variants = prod.variants || [];
    const curVar = variants.find((v) => v.sku_id === state.detail.skuId) || variants[0] || {
      sku_id: '', nama_varian: 'Reguler', harga_jual: prod.harga_mulai || 0, stok_tersedia: 0, berat_gram: prod.berat_gram_default || 0
    };
    const liveStok = getLiveStock(curVar.sku_id, curVar.stok_tersedia);
    const catMeta = CATEGORIES_META.find((m) => m.key === prod.canonical_category) || CATEGORIES_META[2];
    const thumbUrl = curVar.foto_varian_url || prod.foto_url || '';
    const isVariantProduct = prod.canonical_category === 'Fashion' || variants.length > 1;
    const ratingCount = Math.max(0, Number(prod.rating_count) || 0);
    const ratingAvg = Number(prod.rating_avg) || 0;
    const soldLabel = formatTerjualKategori(prod.canonical_category, prod.total_terjual);
    const descText = String(prod.deskripsi || '').trim() || 'Produk resmi berkualitas dari Ekosistem Usaha MQ12.';
    const isLongDesc = descText.length > 160;
    const reviews = Array.isArray(prod.recent_reviews) ? prod.recent_reviews : [];

    // Rekomendasi kategori yang sama (aktif, selain produk ini, urut skor_rekomendasi tertinggi)
    const sameCategoryRecs = allProds
      .filter((p) => p.product_id !== prod.product_id && p.canonical_category === prod.canonical_category && state.visibleCategories[p.canonical_category] !== false)
      .slice()
      .sort((a, b) => (Number(b.skor_rekomendasi) || 0) - (Number(a.skor_rekomendasi) || 0))
      .slice(0, 8);

    return `
      <div class="space-y-4">
        <!-- Breadcrumb / Back -->
        <div class="flex items-center justify-between gap-2">
          <button type="button" onclick="window.I10Store.openView('catalog')" class="px-3 py-1.5 rounded-xl bg-white border border-gray-200 hover:bg-gray-50 text-xs font-extrabold text-[#000080] shadow-xs cursor-pointer">
            <i class="fas fa-arrow-left mr-1"></i>Kembali ke Katalog
          </button>
          <span class="px-2.5 py-1 rounded-lg bg-[#000080]/10 text-[#000080] text-[11px] font-black">${escapeHtml(getCategoryDisplayName(prod.canonical_category))}</span>
        </div>

        <!-- Kartu Utama Detail Produk -->
        <section class="store-surface rounded-2xl shadow-sm border border-black/5 overflow-hidden grid grid-cols-1 md:grid-cols-12">
          <div class="md:col-span-5 bg-black/5 relative aspect-square md:aspect-auto md:min-h-[340px]">
            ${thumbUrl
              ? `<img src="${escapeHtml(thumbUrl)}" alt="${escapeHtml(prod.nama_produk)}" data-fb-icon="${escapeHtml(catMeta.icon)}" data-fb-name="${escapeHtml(prod.nama_produk)}" onerror="window.I10Store.onImgErr(this)" class="w-full h-full object-cover" />`
              : buildFallbackThumbHtml(catMeta.icon, prod.nama_produk)}
            <span class="absolute top-3 left-3 px-2.5 py-1 rounded-lg text-[10px] font-black store-btn-secondary shadow">${escapeHtml(getCategoryDisplayName(prod.canonical_category))}</span>
            ${prod.is_dummy ? '<span class="absolute top-3 right-3 px-2 py-1 rounded-lg text-[10px] font-black bg-amber-400 text-[#000080] shadow">Preview</span>' : ''}
          </div>

          <div class="md:col-span-7 p-4 sm:p-6 flex flex-col justify-between space-y-4">
            <div class="space-y-3">
              <div>
                <h1 class="text-base sm:text-xl font-black store-text-main leading-snug">${escapeHtml(prod.nama_produk)}</h1>
                <div class="flex flex-wrap items-center gap-2 mt-1.5">
                  ${ratingCount > 0
                    ? `<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-amber-50 border border-amber-200 text-xs font-extrabold text-amber-800">&#11088; ${ratingAvg.toFixed(1)} (${ratingCount})</span>`
                    : '<span class="inline-flex items-center px-2 py-0.5 rounded-lg bg-blue-50 border border-blue-200 text-xs font-extrabold i10-text-secondary">Produk Baru</span>'}
                  <span class="text-xs font-bold store-text-muted">&bull; ${escapeHtml(soldLabel)}</span>
                </div>
              </div>

              <div class="rounded-xl p-3 bg-black/[0.03] border border-black/10 flex flex-wrap items-baseline justify-between gap-2">
                <div class="text-2xl font-black store-price">${escapeHtml(rp(curVar.harga_jual || prod.harga_mulai))}</div>
                <div id="detail-live-stock" class="text-xs font-extrabold ${liveStok > 0 ? 'text-emerald-700' : 'text-rose-600'}">
                  ${liveStok > 0 ? `Stok Live: ${liveStok}` : 'Stok Habis'}${prod.canonical_category === 'Fashion' ? ` &bull; ${Number(curVar.berat_gram || prod.berat_gram_default || 0)} gr` : ''}
                </div>
              </div>

              ${isVariantProduct ? `
                <div class="space-y-1.5">
                  <div class="text-xs font-extrabold text-[#000080]">Pilih Varian (Ukuran / Warna)</div>
                  <div class="flex flex-wrap gap-2">
                    ${variants.map((v) => {
                      const vs = getLiveStock(v.sku_id, v.stok_tersedia);
                      const act = v.sku_id === curVar.sku_id;
                      return `<button type="button" ${vs <= 0 ? 'disabled' : ''} onclick="window.I10Store.selectDetailVariant('${escapeHtml(v.sku_id)}')" class="px-3 py-1.5 rounded-xl text-xs font-extrabold border transition-all cursor-pointer ${act ? 'bg-[#800000] text-[#FFD700] border-[#800000]' : 'bg-white text-slate-700 border-gray-200 hover:border-[#800000]'} ${vs <= 0 ? 'opacity-40 line-through cursor-not-allowed' : ''}">
                        ${escapeHtml(v.nama_varian)} <span class="text-[10px] opacity-80">(${vs})</span>
                      </button>`;
                    }).join('')}
                  </div>
                </div>
              ` : ''}

              <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                <div class="flex items-center justify-between p-2.5 rounded-xl bg-gray-50 border border-gray-200">
                  <span class="text-xs font-extrabold text-slate-700">Jumlah</span>
                  <div class="flex items-center gap-2">
                    <button type="button" onclick="window.I10Store.stepDetailQty(-1)" class="w-8 h-8 rounded-lg bg-white border border-gray-300 font-black cursor-pointer">-</button>
                    <span class="w-8 text-center text-sm font-black">${state.detail.qty}</span>
                    <button type="button" onclick="window.I10Store.stepDetailQty(1)" class="w-8 h-8 rounded-lg i10-bg-primary text-[#FFD700] font-black cursor-pointer">+</button>
                  </div>
                </div>
                <input type="text" id="detail-item-note" value="${escapeHtml(state.detail.note)}" oninput="window.I10Store.setDetailNote(this.value)" placeholder="Catatan pesanan (opsional)..." class="px-3 py-2 rounded-xl bg-gray-50 border border-gray-200 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-[#800000]" />
              </div>
            </div>

            <div class="grid grid-cols-2 gap-2.5">
              <button type="button" ${liveStok <= 0 ? 'disabled' : ''} onclick="window.I10Store.addDetailToCart()" class="py-3 px-2 rounded-xl border-2 text-xs sm:text-sm font-black shadow-2xs cursor-pointer transition-all active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed" style="border-color:var(--store-primary);color:var(--store-primary);background:var(--store-surface)">
                <i class="fas fa-cart-plus mr-1"></i>+ Keranjang
              </button>
              <button type="button" ${liveStok <= 0 ? 'disabled' : ''} onclick="window.I10Store.checkoutFromDetail()" class="py-3 px-2 rounded-xl store-btn-primary hover:opacity-95 text-xs sm:text-sm font-black border i10-gold-border shadow cursor-pointer transition-all active:scale-95 disabled:bg-gray-200 disabled:text-gray-400 disabled:border-gray-200">
                <i class="fas fa-bag-shopping mr-1"></i>${liveStok > 0 ? `Checkout (${escapeHtml(rp((Number(curVar.harga_jual || prod.harga_mulai) || 0) * state.detail.qty))})` : 'Stok Habis'}
              </button>
            </div>
          </div>
        </section>

        <!-- TENTANG PRODUK INI (LIPATAN > 160 KARAKTER) -->
        <section class="store-surface rounded-2xl p-4 sm:p-5 shadow-sm border border-black/5 space-y-2">
          <h2 class="text-sm font-black i10-text-secondary"><i class="fas fa-circle-info i10-text-primary mr-1.5"></i>Tentang Produk Ini</h2>
          <p class="text-xs sm:text-sm store-text-main leading-relaxed whitespace-pre-line ${isLongDesc && !state.detail.descExpanded ? 'line-clamp-3' : ''}">${escapeHtml(descText)}</p>
          ${isLongDesc ? `
            <button type="button" onclick="window.I10Store.toggleDetailDesc()" class="text-xs font-extrabold i10-text-primary hover:underline cursor-pointer">
              ${state.detail.descExpanded ? 'Sembunyikan Lainnya' : 'Tampilkan Lainnya'}
            </button>
          ` : ''}
        </section>

        <!-- RATING & ULASAN PEMBELI -->
        <section id="detail-reviews-section" class="store-surface rounded-2xl p-4 sm:p-5 shadow-sm border border-black/5 space-y-4">
          <div class="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-gray-100">
            <div>
              <h2 class="text-sm font-black text-[#000080]"><i class="fas fa-star text-[#FFD700] mr-1.5"></i>Rating &amp; Ulasan Pembeli</h2>
              <div class="text-xs text-slate-500 mt-0.5">
                ${ratingCount > 0 ? `Rata-rata <strong class="text-amber-700">&#11088; ${ratingAvg.toFixed(1)}</strong> dari <strong>${ratingCount}</strong> ulasan terverifikasi` : 'Belum ada ulasan — jadilah pembeli pertama yang mengulas!'}
              </div>
            </div>
            <span class="px-2.5 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-[10px] font-extrabold text-emerald-800"><i class="fas fa-check-circle mr-1"></i>Pembeli Terverifikasi</span>
          </div>

          <!-- Form Kirim Ulasan (1-5 Bintang) -->
          <form onsubmit="window.I10Store.submitProductReview(event)" class="rounded-xl p-3.5 bg-gray-50 border border-gray-200 space-y-3">
            <div class="text-xs font-black text-[#000080]">Tulis Ulasan Anda (Khusus Pesanan Selesai)</div>
            <div class="flex items-center gap-1.5">
              ${[1, 2, 3, 4, 5].map((star) => `
                <button type="button" onclick="window.I10Store.setReviewRating(${star})" class="text-xl leading-none cursor-pointer transition-transform hover:scale-110 ${star <= state.detail.reviewRating ? 'text-[#D97706]' : 'text-gray-300'}" aria-label="Bintang ${star}">&#9733;</button>
              `).join('')}
              <span class="ml-1.5 text-xs font-extrabold text-slate-700">${state.detail.reviewRating} / 5 Bintang</span>
            </div>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <input type="text" id="rev-order-wa" required value="${escapeHtml(state.detail.reviewOrderOrWa)}" oninput="window.I10Store.setReviewField('reviewOrderOrWa', this.value)" placeholder="ID Order / No. WA Pembelian *" class="px-3 py-2 rounded-xl bg-white border border-gray-200 text-xs font-bold focus:outline-none focus:ring-2 focus:ring-[#800000]" />
              <input type="text" id="rev-name" value="${escapeHtml(state.detail.reviewName)}" oninput="window.I10Store.setReviewField('reviewName', this.value)" placeholder="Nama Anda (opsional)" class="px-3 py-2 rounded-xl bg-white border border-gray-200 text-xs font-bold focus:outline-none focus:ring-2 focus:ring-[#800000]" />
            </div>
            <textarea id="rev-comment" rows="2" oninput="window.I10Store.setReviewField('reviewComment', this.value)" placeholder="Bagikan pengalaman kualitas produk/layanan ini..." class="w-full px-3 py-2 rounded-xl bg-white border border-gray-200 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-[#800000]">${escapeHtml(state.detail.reviewComment)}</textarea>
            <button type="submit" ${state.detail.reviewSubmitting ? 'disabled' : ''} class="px-5 py-2 rounded-xl i10-bg-primary text-[#FFD700] text-xs font-black border border-[#FFD700] shadow-xs cursor-pointer disabled:opacity-50">
              <i class="fas ${state.detail.reviewSubmitting ? 'fa-spinner fa-spin' : 'fa-paper-plane'} mr-1"></i>${state.detail.reviewSubmitting ? 'Mengirim Ulasan...' : 'Kirim Ulasan'}
            </button>
          </form>

          <!-- Daftar Ulasan Terbaru -->
          <div class="space-y-2.5">
            ${reviews.length === 0 ? '<div class="text-xs text-slate-400 text-center py-4">Belum ada ulasan ditampilkan untuk produk ini.</div>' : reviews.map((rv) => `
              <div class="p-3 rounded-xl bg-white border border-gray-100 shadow-2xs space-y-1">
                <div class="flex flex-wrap items-center justify-between gap-1">
                  <div class="text-xs font-extrabold text-slate-900">
                    ${escapeHtml(rv.nama_pembeli || 'Pembeli')}
                    ${rv.no_wa_masked ? `<span class="text-[10px] font-mono text-slate-400 font-semibold ml-1">(${escapeHtml(rv.no_wa_masked)})</span>` : ''}
                  </div>
                  <div class="text-[10px] text-slate-400 font-semibold">${escapeHtml(rv.tanggal_wib || '')}</div>
                </div>
                <div class="text-xs text-[#D97706] font-black">${'&#9733;'.repeat(Math.max(1, Math.min(5, Math.round(Number(rv.rating) || 5))))} <span class="text-slate-500 text-[10px]">(${Number(rv.rating) || 5}/5)</span></div>
                ${rv.komentar ? `<p class="text-xs text-slate-700 leading-relaxed">${escapeHtml(rv.komentar)}</p>` : ''}
              </div>
            `).join('')}
          </div>
        </section>

        <!-- REKOMENDASI {KATEGORI} LAINNYA -->
        ${sameCategoryRecs.length > 0 ? `
          <section class="space-y-2.5">
            <h2 class="text-sm font-black i10-text-secondary"><i class="fas fa-thumbs-up i10-text-primary mr-1.5"></i>Rekomendasi ${escapeHtml(getCategoryDisplayName(prod.canonical_category))} Lainnya</h2>
            <div class="grid grid-cols-2 md:grid-cols-4 gap-2.5 md:gap-4">
              ${sameCategoryRecs.map((rpItem) => {
                const rCatMeta = CATEGORIES_META.find((m) => m.key === rpItem.canonical_category) || CATEGORIES_META[2];
                const rCnt = Math.max(0, Number(rpItem.rating_count) || 0);
                const rAvg = Number(rpItem.rating_avg) || 0;
                const rSold = formatTerjualKategori(rpItem.canonical_category, rpItem.total_terjual);
                return `
                  <article onclick="window.I10Store.openProductDetail('${escapeHtml(rpItem.product_id)}')" class="store-surface rounded-xl shadow-sm border border-black/5 hover:shadow-md transition-shadow overflow-hidden cursor-pointer flex flex-col">
                    <div class="relative aspect-square bg-black/5 overflow-hidden">
                      ${rpItem.foto_url
                        ? `<img src="${escapeHtml(rpItem.foto_url)}" alt="${escapeHtml(rpItem.nama_produk)}" data-fb-icon="${escapeHtml(rCatMeta.icon)}" data-fb-name="${escapeHtml(rpItem.nama_produk)}" onerror="window.I10Store.onImgErr(this)" class="w-full h-full object-cover" loading="lazy" />`
                        : buildFallbackThumbHtml(rCatMeta.icon, rpItem.nama_produk)}
                    </div>
                    <div class="p-2.5 space-y-1">
                      <h3 class="text-xs font-bold store-text-main line-clamp-2 leading-snug min-h-[32px]">${escapeHtml(rpItem.nama_produk)}</h3>
                      <div class="text-sm font-black store-price">${escapeHtml(rp(rpItem.harga_mulai))}</div>
                      <div class="flex flex-wrap items-center justify-between gap-1 text-[10px]">
                        ${rCnt > 0 ? `<span class="font-extrabold text-amber-700">&#11088; ${rAvg.toFixed(1)} (${rCnt})</span>` : '<span class="px-1.5 py-0.5 rounded bg-blue-50 i10-text-secondary text-[9px] font-extrabold">Produk Baru</span>'}
                        <span class="store-text-muted font-semibold">${escapeHtml(rSold)}</span>
                      </div>
                    </div>
                  </article>`;
              }).join('')}
            </div>
          </section>
        ` : ''}
      </div>
    `;
  }

  function renderTrackView() {
    const d = state.trackedOrderData;
    const status = d ? String(d.status_order || '') : '';
    const isRejected = status === 'Bukti Ditolak';
    const isExpired = status === 'Kadaluarsa' || status === 'Dibatalkan';
    const curStepIdx = ORDER_STEPS.indexOf(status);

    const statusTabs = ['ALL', 'Menunggu Bayar', 'Menunggu Verifikasi', 'Diproses', 'Dikirim/Siap', 'Selesai', 'Bukti Ditolak'];
    const filteredOrders = (state.myOrders || []).filter((o) => state.trackStatusTab === 'ALL' || o.status_order === state.trackStatusTab);
    const hasQris = Boolean(d && getEffectiveQrisPayload(d));
    const isDummyTrack = Boolean(d && (d.is_dummy || isDummyOrderId(d.order_id)));

    return `
      <div class="space-y-3">
        <!-- HEADER PESANAN SAYA ALA MARKETPLACE -->
        <div class="bg-white rounded-xl p-4 shadow-sm border border-gray-100 space-y-3">
          <div class="flex items-center justify-between gap-2">
            <div>
              <h2 class="text-sm sm:text-base font-black text-[#000080]"><i class="fas fa-box text-[#800000] mr-1.5"></i>Pesanan Saya</h2>
              <p class="text-[11px] text-slate-500">Pantau status pesanan realtime, bayar QRIS dinamis &amp; unggah bukti bayar.</p>
            </div>
            <button type="button" onclick="window.I10Store.openView('catalog')" class="px-3 py-1.5 rounded-lg bg-gray-100 hover:bg-gray-200 text-xs font-extrabold text-slate-700 cursor-pointer">&larr; Belanja</button>
          </div>

          <!-- Horizontal Status Tabs -->
          <div class="flex items-center gap-1.5 overflow-x-auto no-scrollbar border-b border-gray-100 pb-2">
            ${statusTabs.map((tb) => {
              const cnt = tb === 'ALL' ? state.myOrders.length : state.myOrders.filter((o) => o.status_order === tb).length;
              const act = state.trackStatusTab === tb;
              return `<button type="button" onclick="window.I10Store.setTrackStatusTab('${esc(tb)}')" class="px-3 py-1.5 rounded-lg text-[11px] font-extrabold whitespace-nowrap cursor-pointer ${act ? 'i10-bg-primary text-[#FFD700] shadow-xs' : 'bg-gray-100 text-slate-600 hover:bg-gray-200'}">${tb === 'ALL' ? 'Semua' : tb}${cnt > 0 ? ` (${cnt})` : ''}</button>`;
            }).join('')}
          </div>

          <!-- Cari Order ID Manual -->
          <form onsubmit="event.preventDefault(); window.I10Store.trackSpecificOrder(document.getElementById('track-id-input').value)" class="flex gap-2">
            <input type="text" id="track-id-input" value="${esc(state.trackedOrderId)}" placeholder="Cari Order ID (contoh: ORD-2026...)" class="flex-1 px-3 py-2 rounded-xl bg-gray-50 border border-gray-200 text-xs font-bold font-mono focus:outline-none focus:ring-2 focus:ring-[#800000]" />
            <button type="submit" class="px-4 py-2 rounded-xl i10-bg-primary text-[#FFD700] text-xs font-black cursor-pointer">Lacak</button>
          </form>

          ${filteredOrders.length ? `
            <div class="flex items-center gap-1.5 overflow-x-auto no-scrollbar pt-0.5">
              ${filteredOrders.slice(0, 8).map((o) => `<button type="button" onclick="window.I10Store.trackSpecificOrder('${esc(o.order_id)}')" class="px-2.5 py-1.5 rounded-lg text-[10px] font-mono font-bold border cursor-pointer shrink-0 flex items-center gap-1.5 ${o.order_id === state.trackedOrderId ? 'bg-[#000080] text-[#FFD700] border-[#000080]' : 'bg-gray-50 text-slate-700 border-gray-200'}"><span>${esc(o.order_id)}</span><span class="opacity-80">&bull; ${esc(o.status_order || '')}</span></button>`).join('')}
            </div>
          ` : '<div class="text-[11px] text-slate-400">Belum ada riwayat pesanan pada tab status ini.</div>'}
        </div>

        ${d ? `
          <div class="bg-white rounded-xl p-4 sm:p-5 shadow-sm border border-gray-100 space-y-4">
            <div class="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-gray-100">
              <div>
                <div class="text-xs font-mono font-black text-[#000080]">${esc(d.order_id)}</div>
                <div class="text-xs text-slate-600 mt-0.5">${esc(getCategoryDisplayName(d.kategori_order || ''))} &bull; Total: <strong class="text-[#D97706]">${esc(rp(d.total_bayar))}</strong></div>
              </div>
              <span class="px-3 py-1 rounded-full text-xs font-black ${isRejected || isExpired ? 'bg-rose-600 text-white' : (status === 'Selesai' ? 'bg-emerald-600 text-white' : 'i10-bg-primary text-[#FFD700]')}">${esc(status)}</span>
            </div>

            <!-- HORIZONTAL PROGRESS BAR INTERAKTIF (STEPPER DAPUR 4 TAHAP UNTUK MAKANAN) -->
            ${(canonicalCategory(d.kategori_order || '') === 'F&B' || ['MENUNGGU_PEMBAYARAN', 'SEDANG_DIMASAK', 'SIAP_DIAMBIL', 'DIANTAR_KURIR', 'SELESAI'].includes(status)) ? (() => {
              const kitchenSteps = ['Pembayaran', 'Sedang Dimasak', 'Diantar / Siap Diambil', 'Selesai'];
              let kIdx = 0;
              if (status === 'SEDANG_DIMASAK' || status === 'Diproses') kIdx = 1;
              else if (status === 'SIAP_DIAMBIL' || status === 'DIANTAR_KURIR' || status === 'Dikirim/Siap') kIdx = 2;
              else if (status === 'SELESAI' || status === 'Selesai') kIdx = 3;
              return `
                <div class="relative pt-1">
                  <div class="grid grid-cols-4 gap-1.5">
                    ${kitchenSteps.map((stName, i) => {
                      const done = kIdx >= i && !isExpired && !isRejected;
                      const active = kIdx === i && !isExpired && !isRejected;
                      return `<div class="text-center space-y-1">
                        <div class="h-2 rounded-full ${done ? 'i10-bg-primary' : 'bg-gray-200'} ${active ? 'ring-2 ring-[#FFD700]' : ''}"></div>
                        <div class="text-[9px] sm:text-[10px] font-extrabold leading-tight ${done ? 'text-[#800000]' : 'text-slate-400'}">${stName}</div>
                      </div>`;
                    }).join('')}
                  </div>
                </div>`;
            })() : `
              <div class="relative pt-1">
                <div class="grid grid-cols-5 gap-1">
                  ${ORDER_STEPS.map((stName, i) => {
                    const done = curStepIdx >= i && !isExpired;
                    const active = curStepIdx === i && !isExpired;
                    return `<div class="text-center space-y-1">
                      <div class="h-2 rounded-full ${done ? 'i10-bg-primary' : 'bg-gray-200'} ${active ? 'ring-2 ring-[#FFD700]' : ''}"></div>
                      <div class="text-[9px] sm:text-[10px] font-extrabold leading-tight ${done ? 'text-[#800000]' : 'text-slate-400'}">${stName}</div>
                    </div>`;
                  }).join('')}
                </div>
              </div>
            `}

            ${(status === 'Menunggu Bayar' || status === 'MENUNGGU_PEMBAYARAN') ? `
              <div class="rounded-xl p-4 bg-amber-50/70 border border-amber-200 space-y-3">
                <div class="flex flex-wrap items-center justify-between gap-2 text-xs font-extrabold text-amber-950">
                  <div id="track-countdown">Menghitung batas waktu kunci stok...</div>
                  <span class="text-[#800000] font-black">${esc(rp(d.total_bayar))}</span>
                </div>
                ${hasQris ? `
                  <div class="bg-white rounded-xl p-3 border-2 border-[#FFD700] text-center space-y-2">
                    <div class="text-[11px] font-black text-[#800000]">QRIS DINAMIS (NOMINAL TEPAT OTOMATIS)</div>
                    <div id="track-inline-qris" class="flex items-center justify-center min-h-[180px]"></div>
                    <button type="button" onclick="window.I10Store.downloadTrackedQris()" class="px-4 py-2 rounded-lg bg-[#FFD700] text-[#000080] text-xs font-black shadow-xs cursor-pointer"><i class="fas fa-download mr-1"></i>Download PNG QRIS</button>
                  </div>
                ` : `<div class="text-xs font-bold text-[#000080] bg-white p-2.5 rounded-lg border">Transfer: ${esc(d.rekening_transfer || state.config.REKENING_TRANSFER || 'Hubungi Admin via Chat')}</div>`}
                ${isDummyTrack ? `
                  <div class="bg-emerald-50 rounded-xl p-3.5 border border-emerald-300 space-y-2 text-center">
                    <div class="text-xs font-black text-emerald-800"><i class="fas fa-flask mr-1"></i>Simulasi Pesanan Preview (Lokal)</div>
                    <button type="button" onclick="window.I10Store.simulateDummyOrderPaid('${esc(d.order_id)}')" class="w-full py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black shadow cursor-pointer">
                      <i class="fas fa-circle-check mr-1.5"></i>Simulasikan Bayar Lunas
                    </button>
                  </div>
                ` : `
                  <div class="bg-white rounded-xl p-3 border border-gray-200 space-y-2">
                    <div class="text-xs font-extrabold text-[#000080]">Upload Bukti Bayar (Kompresi &lt; 150 KB)</div>
                    <input type="file" id="track-proof-input" accept="image/*" class="w-full text-xs file:mr-2 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:bg-[#800000] file:text-[#FFD700] file:font-extrabold" />
                    <button type="button" onclick="window.I10Store.uploadProof('${esc(d.order_id)}','track-proof-input')" class="w-full py-2 rounded-lg i10-bg-primary text-[#FFD700] text-xs font-black cursor-pointer"><i class="fas fa-cloud-arrow-up mr-1"></i>Kirim Bukti Pembayaran</button>
                  </div>
                `}
              </div>
            ` : ''}

            ${isRejected ? `
              <div class="p-3.5 rounded-xl bg-rose-50 border border-rose-300 space-y-2.5">
                <div class="text-xs font-black text-rose-700"><i class="fas fa-circle-exclamation mr-1"></i>Bukti Pembayaran Ditolak Kasir</div>
                <div class="text-xs text-rose-800">Alasan: <strong>${esc(d.alasan_penolakan || 'Bukti transfer kurang jelas / nominal tidak sesuai.')}</strong></div>
                <input type="file" id="reupload-proof-input" accept="image/*" class="w-full text-xs" />
                <button type="button" onclick="window.I10Store.uploadProof('${esc(d.order_id)}','reupload-proof-input')" class="px-4 py-2 rounded-lg bg-rose-700 text-white text-xs font-black cursor-pointer">Upload Ulang Bukti Bayar</button>
              </div>
            ` : ''}

            ${d.resi_pengiriman ? `<div class="text-xs font-bold bg-gray-50 p-2.5 rounded-xl border border-gray-200">No. Resi Pengiriman: <span class="font-mono text-[#000080]">${esc(d.resi_pengiriman)}</span></div>` : ''}

            ${Array.isArray(d.items) && d.items.length ? `
              <div class="space-y-2 pt-2 border-t border-gray-100">
                ${d.items.map((it) => `
                  <div class="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div>
                      <span class="text-slate-700">${escapeHtml(it.nama_produk)} (${escapeHtml(it.nama_varian)}) x${it.qty}</span>
                      ${it.catatan_item ? `<div class="text-[10px] font-bold text-amber-800"><i class="fas fa-pen-to-square mr-1"></i>${escapeHtml(it.catatan_item)}</div>` : ''}
                    </div>
                    <div class="flex items-center gap-2">
                      <span class="font-extrabold text-slate-900">${escapeHtml(rp(it.subtotal))}</span>
                      ${(status === 'Selesai' || status === 'SELESAI') && (it.product_id || it.id_produk) ? `
                        <button type="button" onclick="window.I10Store.openReviewFromOrder('${escapeHtml(it.product_id || it.id_produk)}','${escapeHtml(d.order_id)}')" class="px-2.5 py-1 rounded-lg bg-[#FFD700] hover:bg-amber-300 text-[#000080] text-[10px] font-black shadow-2xs cursor-pointer">
                          <i class="fas fa-star mr-1"></i>Beri Ulasan
                        </button>
                      ` : ''}
                    </div>
                  </div>
                `).join('')}
              </div>
            ` : ''}
          </div>
        ` : '<div class="bg-white rounded-xl p-8 text-center shadow-sm border border-gray-100 text-xs text-slate-400 font-bold">Pilih pesanan di atas atau masukkan Order ID untuk melacak status secara realtime.</div>'}
      </div>
    `;
  }

  function renderChatView() {
    const wa = normPhone(state.profile.wa);
    return `
      <div class="bg-white rounded-3xl border border-slate-200 shadow-xs overflow-hidden flex flex-col" style="min-height:70vh;">
        <div class="i10-grad text-white p-4 border-b-2 i10-gold-border space-y-2.5">
          <div class="flex items-center justify-between">
            <div>
              <h2 class="text-sm font-black"><i class="fas fa-comments text-[#FFD700] mr-1.5"></i>Chat Toko MQ12</h2>
              <div class="text-[10px] text-amber-100/85">Terhubung langsung ke Inbox Kasir POS per kategori</div>
            </div>
            <button type="button" onclick="window.I10Store.openView('catalog')" class="px-3 py-1 rounded-xl bg-white/15 text-xs font-bold cursor-pointer">&larr; Katalog</button>
          </div>
          <div class="flex gap-1.5 overflow-x-auto no-scrollbar">
            ${CATEGORIES_META.map((c) => `
              <button type="button" onclick="window.I10Store.setChatCategory('${esc(c.key)}')" class="px-3 py-1 rounded-xl text-[11px] font-extrabold whitespace-nowrap cursor-pointer ${state.chatCategory === c.key ? 'bg-[#FFD700] text-[#000080]' : 'bg-white/15 text-white'}">${esc(c.label)}</button>
            `).join('')}
          </div>
        </div>

        ${!wa ? `
          <form onsubmit="window.I10Store.saveChatIdentity(event)" class="p-6 space-y-3 max-w-sm mx-auto my-auto w-full">
            <div class="text-sm font-black text-[#000080] text-center">Mulai Chat Kategori ${esc(getCategoryDisplayName(state.chatCategory))}</div>
            <input type="text" id="chat-id-nama" required value="${esc(state.profile.nama)}" placeholder="Nama Anda" class="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-xs font-bold" />
            <input type="tel" id="chat-id-wa" required placeholder="Nomor WhatsApp (08...)" class="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-xs font-bold" />
            <button type="submit" class="w-full py-2.5 rounded-xl i10-grad text-[#FFD700] text-xs font-black cursor-pointer">Buka Ruang Chat</button>
          </form>
        ` : `
          <div id="chat-messages-box" class="flex-1 p-4 space-y-2.5 overflow-y-auto bg-slate-50 max-h-[52vh]">
            ${state.chatMessages.length === 0 ? '<div class="text-center text-xs text-slate-400 py-10">Belum ada pesan. Sapa admin toko untuk bertanya produk!</div>' : state.chatMessages.map((m) => {
              const isMe = m.sender === 'customer';
              return `
                <div class="flex ${isMe ? 'justify-end' : 'justify-start'}">
                  <div class="max-w-[80%] rounded-2xl px-3.5 py-2 text-xs shadow-xs ${isMe ? 'i10-grad text-white rounded-br-none' : 'bg-white border border-slate-200 text-slate-800 rounded-bl-none'}">
                    ${m.photo_url ? `<a href="${esc(m.photo_url)}" target="_blank" rel="noopener"><img src="${esc(m.photo_url)}" class="rounded-xl max-h-48 mb-1.5 border border-white/20" /></a>` : ''}
                    ${m.text ? `<div class="font-medium leading-relaxed break-words">${esc(m.text)}</div>` : ''}
                    <div class="text-[9px] opacity-70 mt-1 text-right">${m.ts ? new Date(m.ts).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }) : ''}</div>
                  </div>
                </div>`;
            }).join('')}
          </div>
          <form onsubmit="window.I10Store.sendChatText(event)" class="p-3 bg-white border-t border-slate-200 flex items-center gap-2">
            <label class="w-10 h-10 rounded-xl bg-slate-100 hover:bg-slate-200 flex items-center justify-center text-[#800000] cursor-pointer shrink-0" title="Kirim Foto">
              <i class="fas fa-camera"></i>
              <input type="file" accept="image/*" class="hidden" onchange="window.I10Store.sendChatPhoto(this)" />
            </label>
            <input type="text" id="chat-text-input" placeholder="Tulis pesan ke admin ${esc(getCategoryDisplayName(state.chatCategory))}..." class="flex-1 px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-xs font-bold focus:outline-none focus:ring-2 focus:ring-[#800000]" />
            <button type="submit" class="px-4 h-10 rounded-xl i10-grad text-[#FFD700] text-xs font-black cursor-pointer shrink-0"><i class="fas fa-paper-plane"></i></button>
          </form>
        `}
      </div>
    `;
  }

  function renderMain() {
    const main = document.getElementById('store-main');
    if (!main) return;
    syncNavHighlight();
    if (state.view === 'detail') {
      main.innerHTML = renderProductDetailView();
    } else if (state.view === 'track') {
      main.innerHTML = renderTrackView();
      hydrateTrackedOrderWidgets();
    } else if (state.view === 'chat') {
      main.innerHTML = renderChatView();
    } else {
      main.innerHTML = renderCatalogView();
    }
    renderFloatingFoodBar();
  }

  /* ==================== BOOTSTRAP ==================== */

  function syncHeaderHeightVar() {
    const hdr = document.getElementById('store-sticky-header');
    if (!hdr) return;
    const h = Math.ceil(hdr.getBoundingClientRect().height || hdr.offsetHeight || 64);
    document.documentElement.style.setProperty('--store-header-h', h + 'px');
  }

  function init() {
    state.cart = lsGet(LS.CART, []);
    state.myOrders = lsGet(LS.ORDERS, []);
    state.profile = Object.assign(state.profile, lsGet(LS.PROFILE, {}));
    state.foodLocation = Object.assign(state.foodLocation, lsGet(LS.FOOD_LOC, {}));
    state.customer = getCustomerSession();
    if (state.customer) syncProfileFromCustomer(state.customer);
    state.chatCategory = lsGet(LS.CHAT_CAT, 'F&B');
    updateCartBadges();
    updateActiveOrdersBadges();
    updateHeaderAuthSlot();
    renderFloatingFoodBar();
    syncHeaderHeightVar();
    const hdr = document.getElementById('store-sticky-header');
    if (hdr && typeof ResizeObserver === 'function') {
      const ro = new ResizeObserver(syncHeaderHeightVar);
      ro.observe(hdr);
    }
    window.addEventListener('resize', () => { syncHeaderHeightVar(); updateCartFabVisibility(); });

    // Safari iOS Pinch-Zoom Guard (ringan, tanpa non-passive touchmove pada document)
    ['gesturestart', 'gesturechange', 'gestureend'].forEach((evName) => {
      document.addEventListener(evName, (e) => { e.preventDefault(); }, { passive: false });
    });

    // Sembunyikan FAB Keranjang saat kolom ketik fokus di mobile (anti dorongan keyboard)
    const isTextInputEl = (el) => {
      if (!el || !el.tagName) return false;
      const tag = el.tagName.toLowerCase();
      if (tag === 'textarea' || tag === 'select') return true;
      if (tag === 'input') {
        const tp = String(el.type || 'text').toLowerCase();
        return ['text', 'search', 'email', 'tel', 'number', 'password', 'url'].includes(tp);
      }
      return false;
    };
    document.addEventListener('focusin', (e) => {
      if (isTextInputEl(e.target)) {
        state.mobileInputFocused = true;
        updateCartFabVisibility();
      }
    });
    document.addEventListener('focusout', (e) => {
      if (isTextInputEl(e.target)) {
        state.mobileInputFocused = false;
        setTimeout(updateCartFabVisibility, 120);
      }
    });

    // Tutup dropdown notifikasi saat klik di luar
    document.addEventListener('click', (e) => {
      if (!state.notifState.drawerOpen) return;
      const wrap = document.getElementById('header-notif-wrap');
      if (wrap && !wrap.contains(e.target)) closeNotifDropdown();
    });

    initFirebase();

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('./sw.js', { scope: './' })
        .then((reg) => { state.swRegistration = reg; })
        .catch(() => {});
    }
  }

  /* ==================== GOFOOD LOCATION, FLOATING BAR, NOTIFICATIONS & MITRA PORTAL ==================== */

  function parseCoordsClient(str) {
    if (!str) return null;
    const p = String(str).split(',');
    if (p.length < 2) return null;
    const lat = Number(p[0].trim());
    const lng = Number(p[1].trim());
    if (isNaN(lat) || isNaN(lng) || (lat === 0 && lng === 0)) return null;
    return { lat, lng };
  }

  function computeFoodDistanceKm(lapakCoordStr) {
    const custLat = Number(state.foodLocation.lat);
    const custLng = Number(state.foodLocation.lng);
    if (isNaN(custLat) || isNaN(custLng) || !custLat || !custLng) return 0;
    const origin = parseCoordsClient(lapakCoordStr) || state.originCoords || DEFAULT_ORIGIN;
    const km = haversineKm(origin.lat, origin.lng, custLat, custLng) * 1.25;
    return Math.round(km * 10) / 10;
  }

  function detectFoodGpsLocation() {
    if (!navigator.geolocation) {
      showToast('Browser tidak mendukung GPS. Ketik Kecamatan/Desa di kolom wilayah.', 'warning');
      return;
    }
    state.foodLocation.loading = true;
    renderMain();
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = Number(pos.coords.latitude.toFixed(5));
        const lng = Number(pos.coords.longitude.toFixed(5));
        const km = haversineKm(state.originCoords.lat, state.originCoords.lng, lat, lng) * 1.25;
        const maksKm = Number(state.tarifKurir.maks_km) || 25;
        state.foodLocation = {
          lat,
          lng,
          label: `GPS Saya (${lat}, ${lng})`,
          isLuarKota: km > maksKm,
          loading: false
        };
        state.profile.lat = lat;
        state.profile.lng = lng;
        lsSet(LS.FOOD_LOC, state.foodLocation);
        lsSet(LS.PROFILE, state.profile);
        if (state.foodLocation.isLuarKota) {
          state.checkout.deliveryMethod = 'AMBIL_SENDIRI';
          state.checkout.localShippingCost = 0;
        }
        renderMain();
        showToast(`Lokasi GPS terdeteksi (${km.toFixed(1)} km).`, 'success');
      },
      () => {
        state.foodLocation.loading = false;
        renderMain();
        showToast('Izin GPS ditolak. Gunakan pencarian Kecamatan/Desa.', 'warning');
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  }

  async function searchFoodRegionLocation(ev) {
    if (ev && ev.preventDefault) ev.preventDefault();
    const inp = document.getElementById('food-region-input');
    const query = String((inp && inp.value) || '').trim();
    if (!query) { showToast('Masukkan nama Kecamatan atau Desa.', 'warning'); return; }

    const cacheKey = query.toLowerCase();
    const geoCache = lsGet(LS.GEO_CACHE, {});
    let found = geoCache[cacheKey] || null;

    if (!found) {
      state.foodLocation.loading = true;
      renderMain();
      try {
        const resp = await fetch('https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=id&q=' + encodeURIComponent(query));
        const arr = await resp.json();
        if (Array.isArray(arr) && arr[0]) {
          found = {
            lat: Number(Number(arr[0].lat).toFixed(5)),
            lng: Number(Number(arr[0].lon).toFixed(5)),
            label: String(arr[0].display_name || query).split(',').slice(0, 3).join(', ')
          };
          geoCache[cacheKey] = found;
          lsSet(LS.GEO_CACHE, geoCache);
        }
      } catch (e) {}
      state.foodLocation.loading = false;
    }

    if (!found) {
      renderMain();
      showToast('Wilayah tidak ditemukan di peta. Coba nama kecamatan + kabupaten.', 'warning');
      return;
    }

    const km = haversineKm(state.originCoords.lat, state.originCoords.lng, found.lat, found.lng) * 1.25;
    const maksKm = Number(state.tarifKurir.maks_km) || 25;
    state.foodLocation = {
      lat: found.lat,
      lng: found.lng,
      label: found.label,
      isLuarKota: km > maksKm,
      loading: false
    };
    state.profile.kota = query;
    state.profile.lat = found.lat;
    state.profile.lng = found.lng;
    lsSet(LS.FOOD_LOC, state.foodLocation);
    lsSet(LS.PROFILE, state.profile);
    if (state.foodLocation.isLuarKota) {
      state.checkout.deliveryMethod = 'AMBIL_SENDIRI';
      state.checkout.localShippingCost = 0;
    }
    renderMain();
    showToast(`Wilayah ditemukan: ${found.label} (~${km.toFixed(1)} km).`, 'success');
  }

  function promptFoodItemNote(productId) {
    const note = typeof global.prompt === 'function'
      ? global.prompt('Tambahkan catatan khusus untuk porsi ini (contoh: sambal pisah, tanpa bawang):', '')
      : '';
    if (note === null) return;
    addToCart(productId, note);
  }

  function updateCartFabVisibility() {
    ensureRootScrollUnlocked();
    syncNavHighlight();
    const fab = document.getElementById('floating-cart-fab');
    if (!fab) return;
    const modalRoot = document.getElementById('store-modal-root');
    const modalOpen = Boolean(modalRoot && !modalRoot.classList.contains('hidden'));
    const foodBar = document.getElementById('floating-food-checkout-bar');
    const foodBarActive = Boolean(foodBar && !foodBar.classList.contains('hidden'));
    const isMobile = typeof global.innerWidth === 'number' && global.innerWidth < 768;
    const inSubView = state.view !== 'catalog';
    const shouldHide = modalOpen || state.notifState.drawerOpen || foodBarActive || inSubView || (isMobile && state.mobileInputFocused);
    fab.classList.toggle('hidden', shouldHide);
  }

  function renderFloatingFoodBar() {
    const bar = document.getElementById('floating-food-checkout-bar');
    if (!bar) { updateCartFabVisibility(); return; }
    const modalRoot = document.getElementById('store-modal-root');
    const modalOpen = modalRoot && !modalRoot.classList.contains('hidden');
    const hasFood = state.cart.length > 0 && state.cart[0].kategori === 'F&B';

    const chatBtn = document.querySelector('[data-floating-chat-widget]');
    if (chatBtn) { chatBtn.classList.add('hidden', 'md:flex'); }
    if (!hasFood || modalOpen || state.view !== 'catalog' || state.notifState.drawerOpen) {
      bar.className = 'hidden';
      bar.innerHTML = '';
      if (chatBtn) { chatBtn.classList.remove('bottom-20'); }
      updateCartFabVisibility();
      return;
    }

    if (chatBtn) { chatBtn.classList.add('bottom-20'); }
    const totalQty = state.cart.reduce((a, b) => a + b.qty, 0);
    const subtotal = state.cart.reduce((a, b) => a + (b.harga_jual * b.qty), 0);
    const lapakNama = state.cart[0].nama_lapak || 'Toko Resmi MQ12';

    bar.className = 'fixed bottom-20 md:bottom-4 inset-x-3 max-w-2xl mx-auto z-30';
    bar.innerHTML = `
      <button type="button" onclick="window.I10Store.openCartModal()" class="w-full px-4 py-3 rounded-2xl i10-grad text-white border-2 i10-gold-border shadow-2xl flex items-center justify-between gap-3 cursor-pointer active:scale-[0.99] transition-transform">
        <div class="flex items-center gap-2.5 min-w-0 text-left">
          <span class="px-2.5 py-1 rounded-xl store-badge-accent text-xs font-extrabold shrink-0 tabular-nums">${totalQty} Item</span>
          <div class="min-w-0">
            <div class="text-xs font-display font-extrabold truncate">${esc(lapakNama)}</div>
            <div class="text-[10px] opacity-85 truncate">Klik untuk checkout Makanan</div>
          </div>
        </div>
        <div class="flex items-center gap-2 shrink-0">
          <span class="text-sm font-display font-extrabold text-[#FFD700] tabular-nums">${esc(rp(subtotal))}</span>
          ${svgIcon('arrowRight', 'w-4 h-4 shrink-0 text-[#FFD700]')}
        </div>
      </button>`;
    updateCartFabVisibility();
  }

  /* ==================== USAHA NOTIFICATION MANAGER (BELL) ==================== */

  const UsahaNotificationManager = (() => {
    const activeListeners = [];
    const bucketMap = {};
    let bootTs = Date.now();
    const seenIds = {};

    function playChime() {
      try {
        const AudioCtx = global.AudioContext || global.webkitAudioContext;
        if (!AudioCtx) return;
        const ctx = new AudioCtx();
        const now = ctx.currentTime;
        [880, 1175].forEach((freq, idx) => {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(freq, now + idx * 0.14);
          gain.gain.setValueAtTime(0.08, now + idx * 0.14);
          gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.14 + 0.18);
          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.start(now + idx * 0.14);
          osc.stop(now + idx * 0.14 + 0.19);
        });
      } catch (e) {}
    }

    function showOsNotif(item) {
      if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
      try {
        if (state.swRegistration && typeof state.swRegistration.showNotification === 'function') {
          state.swRegistration.showNotification(item.title || 'I10 Store MQ12', {
            body: item.body || '',
            tag: item.id || 'i10-store',
            data: { url: './' }
          });
        } else {
          new Notification(item.title || 'I10 Store MQ12', { body: item.body || '' });
        }
      } catch (e) {}
    }

    function recompute() {
      const merged = [];
      Object.keys(bucketMap).forEach((k) => {
        Object.values(bucketMap[k] || {}).forEach((item) => {
          if (item && item.id) merged.push(item);
        });
      });
      merged.sort((a, b) => (Number(b.created_at_ms) || 0) - (Number(a.created_at_ms) || 0));
      state.notifState.items = merged.slice(0, 40);
      const unread = state.notifState.items.filter((i) => !i.is_read).length;
      state.notifState.unreadCount = unread;

      const badge = document.getElementById('header-notif-badge');
      if (badge) {
        badge.textContent = unread > 99 ? '99+' : String(unread);
        badge.classList.toggle('hidden', unread <= 0);
      }
      if (typeof navigator !== 'undefined') {
        try {
          if (unread > 0 && typeof navigator.setAppBadge === 'function') navigator.setAppBadge(unread).catch(() => {});
          else if (unread === 0 && typeof navigator.clearAppBadge === 'function') navigator.clearAppBadge().catch(() => {});
        } catch (e) {}
      }
      if (state.notifState.drawerOpen) renderNotifDrawer();
    }

    function detachAll() {
      while (activeListeners.length) {
        const entry = activeListeners.pop();
        try { entry.ref.off('value', entry.cb); } catch (e) {}
      }
      Object.keys(bucketMap).forEach((k) => { delete bucketMap[k]; });
      recompute();
    }

    function bindTargets(targetKeys) {
      detachAll();
      if (!db || !Array.isArray(targetKeys) || targetKeys.length === 0) return;
      bootTs = Date.now();
      targetKeys.filter(Boolean).forEach((tk) => {
        const safeTk = fbSafeKey(tk);
        const ref = db.ref('usaha_mq12/public/notifications/' + safeTk).limitToLast(30);
        const cb = (snap) => {
          const val = snap.val() || {};
          bucketMap[safeTk] = val;
          Object.values(val).forEach((item) => {
            if (!item || !item.id || seenIds[item.id]) return;
            seenIds[item.id] = true;
            if (!item.is_read && Number(item.created_at_ms || 0) > bootTs) {
              playChime();
              showOsNotif(item);
            }
          });
          recompute();
        };
        ref.on('value', cb);
        activeListeners.push({ ref, cb, targetKey: safeTk });
      });
    }

    return { bindTargets, detachAll, playChime, getTargetKeys: () => activeListeners.map((a) => a.targetKey) };
  })();

  function syncCustomerNotifications() {
    if (!state.customer || !state.customer.id_pelanggan) {
      UsahaNotificationManager.detachAll();
      return;
    }
    const keys = ['CUST_' + state.customer.id_pelanggan];
    if (state.myMitra && state.myMitra.id_lapak) {
      keys.push('MERCHANT_' + state.myMitra.id_lapak);
    }
    UsahaNotificationManager.bindTargets(keys);
  }

  function closeNotifDropdown() {
    state.notifState.drawerOpen = false;
    const panel = document.getElementById('notif-dropdown-panel');
    if (panel) { panel.classList.add('hidden'); panel.innerHTML = ''; }
    updateCartFabVisibility();
  }

  function openNotifDrawer() {
    if (state.notifState.drawerOpen) { closeNotifDropdown(); return; }
    state.notifState.drawerOpen = true;
    renderNotifDrawer();
    const panel = document.getElementById('notif-dropdown-panel');
    if (panel) panel.classList.remove('hidden');
    renderFloatingFoodBar();
  }

  function renderNotifDrawer() {
    const panel = document.getElementById('notif-dropdown-panel');
    if (!panel) return;
    const items = state.notifState.items || [];
    const notifSupported = typeof Notification !== 'undefined';
    const permText = !notifSupported ? 'Safari iOS' : (Notification.permission === 'granted' ? 'Aktif' : 'Belum diizinkan');

    panel.innerHTML = `
      <div class="max-h-[75vh] flex flex-col">
        <div class="i10-grad text-white p-3.5 flex items-center justify-between border-b-2 i10-gold-border">
          <div>
            <div class="text-[10px] font-extrabold text-[#FFD700] uppercase">Pusat Notifikasi Realtime</div>
            <h3 class="text-sm font-display font-extrabold inline-flex items-center gap-1.5">${svgIcon('bell', 'w-4 h-4 shrink-0')}<span>Notifikasi (${state.notifState.unreadCount} baru)</span></h3>
          </div>
          <button type="button" onclick="window.I10Store.closeNotifDropdown()" class="w-8 h-8 rounded-xl bg-white/15 hover:bg-white/25 inline-flex items-center justify-center cursor-pointer">${svgIcon('x', 'w-4 h-4 shrink-0')}</button>
        </div>
        <div class="p-2.5 bg-black/[0.02] border-b border-black/10 flex flex-wrap items-center justify-between gap-2">
          <button type="button" onclick="window.I10Store.enableAndTestNotifSound()" class="px-2.5 py-1.5 rounded-xl store-btn-secondary text-[11px] font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer">
            ${svgIcon('volume', 'w-3.5 h-3.5 shrink-0')}<span>Notif &amp; Tes Suara (${esc(permText)})</span>
          </button>
          ${state.notifState.unreadCount > 0 ? `<button type="button" onclick="window.I10Store.markAllNotifsRead()" class="px-2.5 py-1.5 rounded-xl bg-emerald-600 text-white text-[11px] font-extrabold cursor-pointer">Tandai Dibaca</button>` : ''}
        </div>
        <div class="p-3 overflow-y-auto space-y-2 flex-1">
          ${!state.customer ? '<div class="p-5 text-center text-xs store-text-muted font-bold">Silakan Login terlebih dahulu untuk menerima notifikasi pesanan &amp; kedai secara realtime.</div>' : (items.length === 0 ? '<div class="p-5 text-center text-xs store-text-muted font-bold">Belum ada notifikasi baru.</div>' : items.map((n) => `
            <div class="p-3 rounded-xl border ${n.is_read ? 'bg-white border-gray-100 opacity-75' : 'bg-amber-50/80 border-amber-300'} space-y-1">
              <div class="flex items-center justify-between gap-2">
                <span class="text-xs font-extrabold store-text-main">${esc(n.title)}</span>
                <span class="text-[9px] font-bold store-text-muted shrink-0 tabular-nums">${esc(n.created_at_wib || '')}</span>
              </div>
              <div class="text-[11px] store-text-muted leading-snug">${esc(n.body)}</div>
            </div>
          `).join(''))}
        </div>
      </div>`;
  }

  async function enableAndTestNotifSound() {
    UsahaNotificationManager.playChime();
    if (typeof Notification === 'undefined') {
      showToast('Suara lonceng diuji. Browser ini (Safari iOS) tidak mendukung Web Notification tanpa Add to Home Screen.', 'info');
      return;
    }
    try {
      const p = await Notification.requestPermission();
      showToast(p === 'granted' ? 'Notifikasi HP aktif & suara berhasil diuji!' : 'Izin notifikasi ditolak browser.', p === 'granted' ? 'success' : 'warning');
    } catch (e) {}
    if (state.notifState.drawerOpen) renderNotifDrawer();
  }

  async function markAllNotifsRead() {
    const keys = UsahaNotificationManager.getTargetKeys();
    for (const tk of keys) {
      try { await apiPost({ action: 'markNotificationsRead', target_key: tk, mark_all: true }); } catch (e) {}
    }
    showToast('Semua notifikasi ditandai sudah dibaca.', 'success');
  }

  /* ==================== MITRA LAPAK / PORTAL "KEDAI SAYA" ==================== */

  function bindMyMitraRealtime(idLapak) {
    if (state.mitraLiveRef) { try { state.mitraLiveRef.off(); } catch (e) {} state.mitraLiveRef = null; }
    if (!db || !idLapak) return;
    state.mitraLiveRef = db.ref('usaha_mq12/public/merchants/' + fbSafeKey(idLapak));
    state.mitraLiveRef.on('value', (snap) => {
      const v = snap.val();
      if (v && typeof v === 'object') {
        state.myMitra = Object.assign({}, state.myMitra || {}, v);
        if (document.getElementById('mitra-portal-modal')) renderMitraModal();
      }
    });
  }

  async function fetchMyMitraSilent() {
    if (!state.customer || !state.customer.id_pelanggan) return;
    try {
      const res = await apiPost({ action: 'getMyMitraDashboard', id_pelanggan: state.customer.id_pelanggan });
      if (res && res.has_merchant && res.merchant) {
        state.myMitra = res.merchant;
        state.myMitraMenus = res.menus || [];
        state.myMitraOrders = res.orders || [];
        state.myMitraWallet = res.wallet || state.myMitraWallet;
        bindMyMitraRealtime(res.merchant.id_lapak);
        syncCustomerNotifications();
        updateHeaderAuthSlot();
      }
    } catch (e) {}
  }

  async function openMitraPortal() {
    if (!state.customer) { openAuthModal('login'); return; }
    state.mitraModal.loading = true;
    state.mitraModal.error = '';
    state.mitraModal.resubmitMode = false;
    renderMitraModal();
    const root = document.getElementById('store-modal-root');
    if (root) root.classList.remove('hidden');
    renderFloatingFoodBar();

    try {
      const res = await apiPost({ action: 'getMyMitraDashboard', id_pelanggan: state.customer.id_pelanggan });
      state.myMitra = res.has_merchant ? res.merchant : null;
      state.myMitraMenus = res.menus || [];
      state.myMitraOrders = res.orders || [];
      state.myMitraWallet = res.wallet || state.myMitraWallet;
      if (state.myMitra && state.myMitra.id_lapak) {
        bindMyMitraRealtime(state.myMitra.id_lapak);
        syncCustomerNotifications();
      }
    } catch (e) {
      state.mitraModal.error = e.message || 'Gagal memuat data kedai.';
    }
    state.mitraModal.loading = false;
    renderMitraModal();
  }

  function renderMitraModal() {
    const root = document.getElementById('store-modal-root');
    if (!root) return;
    const mm = state.mitraModal;
    const m = state.myMitra;
    const status = m ? String(m.status_approval || 'PENDING').toUpperCase() : '';

    let bodyHtml = '';
    if (mm.loading) {
      bodyHtml = '<div class="py-12 text-center text-xs font-bold store-text-muted"><i class="fas fa-spinner fa-spin text-xl i10-text-primary mb-2"></i><div>Memuat Portal Kedai Makanan...</div></div>';
    } else if (!m || (status === 'DITOLAK' && mm.resubmitMode)) {
      bodyHtml = `
        <form onsubmit="window.I10Store.submitRegisterMitra(event)" class="space-y-3">
          <div class="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-950 font-bold">
            <i class="fas fa-store text-[#800000] mr-1"></i>Daftarkan dapur/kedai makanan Anda. Setelah diverifikasi Admin POS, menu Anda langsung tampil di etalase Makanan I10-Store.
          </div>
          <input type="text" id="mitra-nama" required value="${esc((m && m.nama_lapak) || '')}" placeholder="Nama Kedai / Warung *" class="w-full px-3 py-2 rounded-xl bg-white border border-gray-200 text-xs font-bold" />
          <textarea id="mitra-desc" rows="2" placeholder="Deskripsi singkat menu andalan..." class="w-full px-3 py-2 rounded-xl bg-white border border-gray-200 text-xs font-bold">${esc((m && m.deskripsi_lapak) || '')}</textarea>
          <div class="space-y-1">
            <label class="text-[10px] font-extrabold uppercase store-text-muted">Foto Profil Kedai (Opsional)</label>
            <input type="file" accept="image/*" onchange="window.I10Store.onSelectMitraPhoto(this)" class="w-full text-[11px] file:mr-2 file:py-1 file:px-2.5 file:rounded-lg file:border-0 file:bg-[#800000] file:text-[#FFD700] file:font-black" />
          </div>
          <input type="text" id="mitra-alamat" required value="${esc((m && m.alamat_dapur) || '')}" placeholder="Alamat Lengkap Dapur *" class="w-full px-3 py-2 rounded-xl bg-white border border-gray-200 text-xs font-bold" />
          <div class="grid grid-cols-2 gap-2">
            <input type="text" id="mitra-kota" required value="${esc((m && m.kota_lapak) || '')}" placeholder="Kota / Kecamatan *" class="px-3 py-2 rounded-xl bg-white border border-gray-200 text-xs font-bold" />
            <input type="text" id="mitra-jam" value="${esc((m && m.jam_operasional) || '08:00 - 20:00 WIB')}" placeholder="Jam Operasional" class="px-3 py-2 rounded-xl bg-white border border-gray-200 text-xs font-bold" />
          </div>
          <div class="flex gap-2">
            <input type="text" id="mitra-gps" required value="${esc((m && m.koordinat_gps) || '')}" placeholder="Koordinat GPS (-7.xxxx, 112.xxxx) *" class="flex-1 min-w-0 px-3 py-2 rounded-xl bg-white border border-gray-200 text-xs font-mono font-bold" />
            <button type="button" onclick="window.I10Store.detectMitraGps()" class="px-3 py-2 rounded-xl store-btn-secondary text-[11px] font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer shrink-0">${svgIcon('locate', 'w-4 h-4 shrink-0')}<span>GPS</span></button>
          </div>
          <input type="text" id="mitra-rek" required value="${esc((m && m.info_rekening_pencairan) || '')}" placeholder="Info Rekening Pencairan (Bank - No.Rek - A.n) *" class="w-full px-3 py-2 rounded-xl bg-white border border-gray-200 text-xs font-bold" />
          <button type="submit" ${mm.saving ? 'disabled' : ''} class="w-full py-3 rounded-xl i10-grad text-[#FFD700] text-xs font-black shadow cursor-pointer">
            <i class="fas ${mm.saving ? 'fa-spinner fa-spin' : 'fa-paper-plane'} mr-1"></i>${mm.saving ? 'Mengirim Pengajuan...' : (mm.resubmitMode ? 'Kirim Ulang Pengajuan Kedai' : 'Ajukan Pendaftaran Kedai')}
          </button>
        </form>`;
    } else if (status === 'PENDING') {
      bodyHtml = `
        <div class="rounded-2xl p-5 bg-amber-50 border-2 border-amber-300 text-center space-y-3">
          <div class="w-14 h-14 rounded-2xl mx-auto i10-grad text-[#FFD700] flex items-center justify-center text-2xl shadow"><i class="fas fa-hourglass-half"></i></div>
          <div class="text-[10px] font-black uppercase text-amber-800 tracking-wider">Kartu Bukti Pengajuan Kedai</div>
          <div class="text-base font-black text-[#000080]">${esc(m.nama_lapak)}</div>
          <div class="inline-block px-3 py-1 rounded-lg bg-white border border-amber-300 font-mono text-xs font-black text-[#800000]">${esc(m.id_lapak)}</div>
          <div class="text-xs font-extrabold text-amber-950">Status: <span class="px-2 py-0.5 rounded-full bg-amber-200">Menunggu Verifikasi Admin POS</span></div>
          <p class="text-[11px] text-slate-600">Halaman ini terhubung realtime ke Firebase. Begitu Admin POS menyetujui, Portal Kelola Kedai Saya otomatis terbuka.</p>
        </div>`;
    } else if (status === 'DITOLAK') {
      bodyHtml = `
        <div class="rounded-2xl p-5 bg-rose-50 border-2 border-rose-300 space-y-3 text-center">
          <i class="fas fa-circle-xmark text-3xl text-rose-600"></i>
          <div class="text-sm font-black text-rose-800">Pengajuan Kedai Ditolak (${esc(m.id_lapak)})</div>
          <div class="p-3 rounded-xl bg-white border border-rose-200 text-xs text-rose-900 font-bold">Alasan: ${esc(m.alasan_tolak || 'Data kurang lengkap.')}</div>
          <button type="button" onclick="window.I10Store.startMitraResubmit()" class="w-full py-2.5 rounded-xl i10-grad text-[#FFD700] text-xs font-black cursor-pointer">
            <i class="fas fa-rotate-right mr-1"></i>Perbaiki &amp; Ajukan Ulang
          </button>
        </div>`;
    } else if (status === 'SUSPEND') {
      bodyHtml = `
        <div class="rounded-2xl p-5 bg-slate-100 border border-slate-300 text-center space-y-2">
          <i class="fas fa-ban text-3xl text-slate-500"></i>
          <div class="text-sm font-black text-slate-800">Kedai Dibekukan Sementara</div>
          <p class="text-xs text-slate-600">${esc(m.alasan_tolak || 'Silakan hubungi Admin POS untuk aktivasi kembali.')}</p>
        </div>`;
    } else {
      // STATUS === AKTIF -> PORTAL KELOLA KEDAI SAYA (3 TAB)
      const isBuka = m.is_buka === true || String(m.is_buka).toUpperCase() === 'YA';
      const w = state.myMitraWallet || {};
      bodyHtml = `
        <div class="space-y-3">
          <div class="rounded-2xl p-3.5 bg-emerald-50 border border-emerald-200 flex items-center justify-between gap-2">
            <div class="min-w-0">
              <div class="text-xs font-black text-emerald-950 truncate">${esc(m.nama_lapak)} <span class="font-mono text-[10px] text-emerald-700">(${esc(m.id_lapak)})</span></div>
              <div class="text-[10px] font-bold text-emerald-800">Status Kedai: <strong>${isBuka ? 'BUKA (Menerima Order)' : 'TUTUP SEMENTARA'}</strong></div>
            </div>
            <button type="button" onclick="window.I10Store.toggleMitraOpen()" class="px-3 py-1.5 rounded-xl text-[11px] font-black cursor-pointer ${isBuka ? 'bg-rose-600 text-white' : 'bg-emerald-600 text-white'}">
              ${isBuka ? 'Tutup Kedai' : 'Buka Kedai'}
            </button>
          </div>

          <div class="grid grid-cols-3 gap-1.5 bg-black/5 p-1 rounded-xl">
            <button type="button" onclick="window.I10Store.setMitraTab('menus')" class="py-1.5 rounded-lg text-[11px] font-black cursor-pointer ${mm.tab === 'menus' ? 'store-btn-primary shadow-xs' : 'store-text-muted'}">Menu Saya (${state.myMitraMenus.length})</button>
            <button type="button" onclick="window.I10Store.setMitraTab('orders')" class="py-1.5 rounded-lg text-[11px] font-black cursor-pointer ${mm.tab === 'orders' ? 'store-btn-primary shadow-xs' : 'store-text-muted'}">Pesanan (${state.myMitraOrders.length})</button>
            <button type="button" onclick="window.I10Store.setMitraTab('wallet')" class="py-1.5 rounded-lg text-[11px] font-black cursor-pointer ${mm.tab === 'wallet' ? 'store-btn-primary shadow-xs' : 'store-text-muted'}">Dompet</button>
          </div>

          ${mm.tab === 'menus' ? `
            <form onsubmit="window.I10Store.submitSaveMitraMenu(event)" class="rounded-2xl p-3.5 bg-black/[0.02] border border-black/10 space-y-2">
              <div class="text-xs font-black i10-text-secondary">${mm.editMenuId ? 'Edit Menu' : '+ Tambah Menu Makanan Baru'}</div>
              <input type="text" id="mm-nama" required placeholder="Nama Menu *" class="w-full px-3 py-2 rounded-xl bg-white border border-gray-200 text-xs font-bold" />
              <div class="grid grid-cols-3 gap-2">
                <input type="text" id="mm-sub" placeholder="Sub-kategori (Nasi/Minuman)" class="px-2.5 py-2 rounded-xl bg-white border border-gray-200 text-xs font-bold" />
                <input type="number" id="mm-harga" required min="1000" placeholder="Harga (Rp) *" class="px-2.5 py-2 rounded-xl bg-white border border-gray-200 text-xs font-bold" />
                <input type="number" id="mm-kuota" required min="0" value="15" placeholder="Kuota *" class="px-2.5 py-2 rounded-xl bg-white border border-gray-200 text-xs font-bold" />
              </div>
              <input type="text" id="mm-desc" placeholder="Deskripsi menu..." class="w-full px-3 py-2 rounded-xl bg-white border border-gray-200 text-xs font-bold" />
              <button type="submit" ${mm.saving ? 'disabled' : ''} class="w-full py-2 rounded-xl store-btn-primary text-xs font-black cursor-pointer">${mm.saving ? 'Menyimpan...' : 'Simpan Menu ke Etalase'}</button>
            </form>
            <div class="space-y-2">
              ${state.myMitraMenus.length === 0 ? '<div class="text-center py-4 text-xs store-text-muted">Belum ada menu. Tambahkan menu pertama Anda di atas!</div>' : state.myMitraMenus.map((mn) => `
                <div class="p-3 rounded-xl bg-white border border-gray-200 flex items-center justify-between gap-2">
                  <div class="min-w-0">
                    <div class="text-xs font-black truncate">${esc(mn.nama_produk)}</div>
                    <div class="text-[10px] store-text-muted">${esc(mn.sub_kategori || 'Menu')} &bull; <strong class="store-price">${esc(rp(mn.harga_jual))}</strong> &bull; Sisa ${mn.stok_tersedia} porsi</div>
                  </div>
                  <button type="button" onclick="window.I10Store.editMitraMenu('${esc(mn.product_id)}')" class="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-[10px] font-black cursor-pointer shrink-0">Edit</button>
                </div>
              `).join('')}
            </div>
          ` : ''}

          ${mm.tab === 'orders' ? `
            <div class="space-y-2.5">
              ${state.myMitraOrders.length === 0 ? '<div class="text-center py-6 text-xs store-text-muted">Belum ada pesanan masuk untuk kedai Anda.</div>' : state.myMitraOrders.map((o) => {
                const st = String(o.status_order || '');
                const isPaidReady = ['Diproses', 'SEDANG_DIMASAK', 'SIAP_DIAMBIL', 'DIANTAR_KURIR'].includes(st);
                return `
                  <div class="p-3 rounded-2xl bg-white border border-gray-200 space-y-2">
                    <div class="flex items-center justify-between gap-2">
                      <span class="text-xs font-mono font-black text-[#000080]">${esc(o.order_id)}</span>
                      <span class="px-2 py-0.5 rounded-full text-[10px] font-black bg-amber-100 text-amber-900">${esc(st)}</span>
                    </div>
                    <div class="text-[11px] font-bold text-slate-700">${esc(o.customer_nama)} &bull; ${esc(o.metode_kirim)} &bull; <strong>${esc(rp(o.subtotal_produk))}</strong></div>
                    <div class="space-y-1 bg-slate-50 p-2 rounded-xl text-[11px]">
                      ${(o.items || []).map((it) => `<div><strong>${it.qty}x</strong> ${esc(it.nama_produk)}${it.catatan_item ? ` <span class="text-amber-800 font-bold">[${esc(it.catatan_item)}]</span>` : ''}</div>`).join('')}
                    </div>
                    ${isPaidReady ? `
                      <div class="flex flex-wrap gap-1.5">
                        ${(st === 'Diproses' || st === 'SEDANG_DIMASAK') ? `
                          <button type="button" onclick="window.I10Store.mitraUpdateOrderStatus('${esc(o.order_id)}','SIAP_DIAMBIL')" class="px-2.5 py-1.5 rounded-lg bg-[#000080] text-[#FFD700] text-[10px] font-black cursor-pointer">Siap Diambil</button>
                          <button type="button" onclick="window.I10Store.mitraUpdateOrderStatus('${esc(o.order_id)}','DIANTAR_KURIR')" class="px-2.5 py-1.5 rounded-lg bg-amber-600 text-white text-[10px] font-black cursor-pointer">Diantar Kurir</button>
                        ` : ''}
                        <button type="button" onclick="window.I10Store.mitraUpdateOrderStatus('${esc(o.order_id)}','SELESAI')" class="px-2.5 py-1.5 rounded-lg bg-emerald-600 text-white text-[10px] font-black cursor-pointer">Tandai Selesai</button>
                      </div>
                    ` : `<div class="text-[10px] text-slate-400 font-bold">${st === 'Selesai' || st === 'SELESAI' ? 'Pesanan telah selesai.' : 'Menunggu verifikasi pembayaran oleh Kasir POS.'}</div>`}
                  </div>`;
              }).join('')}
            </div>
          ` : ''}

          ${mm.tab === 'wallet' ? `
            <div class="grid grid-cols-2 gap-2.5">
              <div class="p-3.5 rounded-2xl bg-amber-50 border border-amber-200">
                <div class="text-[10px] font-extrabold text-amber-800">Saldo Belum Cair</div>
                <div class="text-base font-black text-[#800000]">${esc(rp(w.belum_cair || 0))}</div>
              </div>
              <div class="p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200">
                <div class="text-[10px] font-extrabold text-emerald-800">Sudah Dicairkan</div>
                <div class="text-base font-black text-emerald-700">${esc(rp(w.sudah_cair || 0))}</div>
              </div>
              <div class="p-3.5 rounded-2xl bg-slate-50 border border-slate-200">
                <div class="text-[10px] font-extrabold text-slate-500">Total Penjualan Kotor</div>
                <div class="text-sm font-black text-slate-800">${esc(rp(w.total_kotor || 0))}</div>
              </div>
              <div class="p-3.5 rounded-2xl bg-slate-50 border border-slate-200">
                <div class="text-[10px] font-extrabold text-slate-500">Fee Platform (${w.persen_fee_platform || 10}%)</div>
                <div class="text-sm font-black text-slate-800">${esc(rp(w.total_fee || 0))}</div>
              </div>
            </div>
            <div class="text-[11px] store-text-muted bg-black/[0.02] p-3 rounded-xl border border-black/10">Rekening Pencairan: <strong>${esc(m.info_rekening_pencairan || '-')}</strong></div>
          ` : ''}
        </div>`;
    }

    root.innerHTML = `
      <div id="mitra-portal-modal" class="w-full max-w-lg store-surface rounded-t-3xl sm:rounded-3xl shadow-2xl overflow-hidden max-h-[92vh] flex flex-col">
        <div class="i10-grad text-white p-4 flex items-center justify-between border-b-2 i10-gold-border">
          <div>
            <div class="text-[10px] font-black text-[#FFD700] uppercase">Kemitraan Dapur Eksternal I10-Store</div>
            <h3 class="text-sm font-black"><i class="fas fa-store mr-1.5"></i>${m ? 'Portal Kedai Saya' : 'Buka Kedai Makanan'}</h3>
          </div>
          <button type="button" onclick="window.I10Store.closeModal()" class="w-8 h-8 rounded-xl bg-white/15 flex items-center justify-center cursor-pointer"><i class="fas fa-times"></i></button>
        </div>
        <div class="p-4 overflow-y-auto space-y-3">
          ${mm.error ? `<div class="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-xs font-bold text-rose-700">${esc(mm.error)}</div>` : ''}
          ${bodyHtml}
        </div>
      </div>`;
  }

  async function onSelectMitraPhoto(inputEl) {
    const file = inputEl && inputEl.files && inputEl.files[0];
    if (!file) return;
    try {
      const comp = await compressAvatar256(file);
      state.mitraModal.fotoBase64 = comp.dataUrl;
      state.mitraModal.fotoPreview = comp.dataUrl;
      showToast('Foto kedai siap diunggah.', 'success');
    } catch (e) {
      showToast('Gagal memproses foto kedai.', 'error');
    }
  }

  function detectMitraGps() {
    if (!navigator.geolocation) { showToast('Browser tidak mendukung GPS.', 'warning'); return; }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const inp = document.getElementById('mitra-gps');
        if (inp) inp.value = `${pos.coords.latitude.toFixed(5)}, ${pos.coords.longitude.toFixed(5)}`;
        showToast('Koordinat GPS dapur terisi!', 'success');
      },
      () => showToast('Gagal mengambil GPS. Ketik manual lat, lng.', 'warning'),
      { enableHighAccuracy: true, timeout: 10000 }
    );
  }

  async function submitRegisterMitra(ev) {
    if (ev && ev.preventDefault) ev.preventDefault();
    if (!state.customer) return;
    const g = (id) => String(((document.getElementById(id) || {}).value) || '').trim();
    state.mitraModal.saving = true; state.mitraModal.error = ''; renderMitraModal();
    try {
      const res = await apiPost({
        action: 'registerMitraLapak',
        id_pelanggan: state.customer.id_pelanggan,
        nama_lapak: g('mitra-nama'),
        deskripsi_lapak: g('mitra-desc'),
        alamat_dapur: g('mitra-alamat'),
        kota_lapak: g('mitra-kota'),
        jam_operasional: g('mitra-jam'),
        koordinat_gps: g('mitra-gps'),
        info_rekening_pencairan: g('mitra-rek'),
        foto_base64: state.mitraModal.fotoBase64 || ''
      });
      state.myMitra = res.merchant;
      state.mitraModal.resubmitMode = false;
      state.mitraModal.fotoBase64 = '';
      bindMyMitraRealtime(res.id_lapak);
      syncCustomerNotifications();
      showToast('Pengajuan kedai berhasil dikirim! Menunggu verifikasi Admin POS.', 'success');
    } catch (e) {
      state.mitraModal.error = e.message || 'Gagal mengajukan kedai.';
    }
    state.mitraModal.saving = false;
    renderMitraModal();
  }

  async function toggleMitraOpen() {
    if (!state.customer || !state.myMitra) return;
    try {
      const res = await apiPost({ action: 'toggleMitraLapakOpen', id_pelanggan: state.customer.id_pelanggan });
      if (res.merchant) state.myMitra = res.merchant;
      showToast(res.is_buka ? 'Kedai kini BUKA!' : 'Kedai ditutup sementara.', 'success');
      renderMitraModal();
    } catch (e) { showToast(e.message || 'Gagal mengubah status kedai.', 'error'); }
  }

  async function submitSaveMitraMenu(ev) {
    if (ev && ev.preventDefault) ev.preventDefault();
    if (!state.customer) return;
    const g = (id) => String(((document.getElementById(id) || {}).value) || '').trim();
    state.mitraModal.saving = true; renderMitraModal();
    try {
      await apiPost({
        action: 'saveMitraMenu',
        id_pelanggan: state.customer.id_pelanggan,
        product_id: state.mitraModal.editMenuId || '',
        nama_produk: g('mm-nama'),
        sub_kategori: g('mm-sub') || 'Menu Utama',
        harga_jual: Number(g('mm-harga')) || 0,
        kuota_harian: Number(g('mm-kuota')) || 0,
        deskripsi: g('mm-desc')
      });
      state.mitraModal.editMenuId = '';
      showToast('Menu berhasil disimpan & langsung tampil di etalase!', 'success');
      await openMitraPortal();
    } catch (e) {
      state.mitraModal.saving = false;
      state.mitraModal.error = e.message || 'Gagal menyimpan menu.';
      renderMitraModal();
    }
  }

  function editMitraMenu(productId) {
    const mn = state.myMitraMenus.find((x) => x.product_id === productId);
    if (!mn) return;
    state.mitraModal.editMenuId = productId;
    renderMitraModal();
    requestAnimationFrame(() => {
      const s = (id, v) => { const el = document.getElementById(id); if (el) el.value = v; };
      s('mm-nama', mn.nama_produk || '');
      s('mm-sub', mn.sub_kategori || '');
      s('mm-harga', mn.harga_jual || 0);
      s('mm-kuota', mn.stok_fisik || 0);
      s('mm-desc', mn.deskripsi || '');
    });
  }

  async function mitraUpdateOrderStatus(orderId, statusOrder) {
    if (!state.customer) return;
    try {
      await apiPost({ action: 'updateMitraOrderStatus', id_pelanggan: state.customer.id_pelanggan, order_id: orderId, status_order: statusOrder });
      showToast(`Status pesanan ${orderId} diperbarui ke ${statusOrder}.`, 'success');
      await openMitraPortal();
    } catch (e) { showToast(e.message || 'Gagal memperbarui status pesanan.', 'error'); }
  }

  global.I10Store = {
    openView,
    goHome,
    openMobileAccount,
    openCartModal,
    closeModal,
    closeNotifDropdown,
    setCategory: (c) => {
      state.activeCategory = c;
      if (c !== 'F&B') state.foodSubCategory = 'ALL';
      state.view = 'catalog';
      renderMain();
      requestAnimationFrame(() => {
        const dockEl = document.getElementById('floating-cat-dock');
        if (dockEl) {
          const btns = dockEl.querySelectorAll('[data-cat-key]');
          for (let i = 0; i < btns.length; i++) {
            if (btns[i].getAttribute('data-cat-key') === c) {
              const btnEl = btns[i];
              if (typeof dockEl.scrollTo === 'function') {
                dockEl.scrollTo({ left: btnEl.offsetLeft - (dockEl.clientWidth / 2) + (btnEl.offsetWidth / 2), behavior: 'smooth' });
              }
              break;
            }
          }
        }
        const catalogSection = document.getElementById('catalog-products-section');
        if (catalogSection && typeof global.scrollTo === 'function') {
          const hdr = document.querySelector('header');
          const hdrH = hdr ? hdr.offsetHeight : 64;
          const targetY = Math.max(0, catalogSection.getBoundingClientRect().top + global.scrollY - hdrH - 12);
          global.scrollTo({ top: targetY, behavior: 'smooth' });
        }
      });
    },
    setFoodSubCategory: (sc) => { state.foodSubCategory = sc || 'ALL'; renderMain(); },
    detectFoodGpsLocation,
    searchFoodRegionLocation,
    promptFoodItemNote,
    openNotifDrawer,
    enableAndTestNotifSound,
    markAllNotifsRead,
    openMitraPortal,
    onSelectMitraPhoto,
    detectMitraGps,
    submitRegisterMitra,
    toggleMitraOpen,
    setMitraTab: (t) => { state.mitraModal.tab = t; renderMitraModal(); },
    startMitraResubmit: () => { state.mitraModal.resubmitMode = true; renderMitraModal(); },
    submitSaveMitraMenu,
    editMitraMenu,
    mitraUpdateOrderStatus,
    setSortBy: (s) => { state.sortBy = s || 'recommended'; renderMain(); },
    openProductDetail,
    openReviewFromOrder,
    selectDetailVariant: (skuId) => { state.detail.skuId = skuId; state.detail.qty = 1; renderMain(); },
    stepDetailQty: (delta) => {
      const prod = getEffectiveProducts().find((p) => p.product_id === state.detail.productId);
      const curVar = prod && (prod.variants || []).find((v) => v.sku_id === state.detail.skuId);
      const maxStok = curVar ? getLiveStock(curVar.sku_id, curVar.stok_tersedia) : 99;
      state.detail.qty = Math.max(1, Math.min(Math.max(1, maxStok), state.detail.qty + delta));
      renderMain();
    },
    setDetailNote: (v) => { state.detail.note = v; },
    toggleDetailDesc: () => { state.detail.descExpanded = !state.detail.descExpanded; renderMain(); },
    addDetailToCart,
    checkoutFromDetail,
    openAuthModal,
    loginWithGoogle,
    switchAuthTab: (t) => openAuthModal(t),
    toggleAuthPwd: () => { state.authModal.showPwd = !state.authModal.showPwd; renderAuthModal(); },
    setAuthKeepLoggedIn: (v) => { state.authModal.keepLoggedIn = Boolean(v); },
    openTrackFromAuth: () => { state.pendingCheckoutAfterAuth = false; closeModal(); openView('track'); },
    setRegField: (k, v) => { state.authModal[k] = v; },
    onRegPhoneInput: (v) => {
      state.authModal.regPhone = v;
      state.authModal.regPhoneErr = validateRegPhoneFormat(v);
      const errEl = document.getElementById('auth-reg-phone-err');
      const inpEl = document.getElementById('auth-reg-phone');
      if (errEl) {
        errEl.textContent = state.authModal.regPhoneErr;
        errEl.classList.toggle('hidden', !state.authModal.regPhoneErr);
      }
      if (inpEl) {
        inpEl.classList.toggle('border-rose-500', Boolean(state.authModal.regPhoneErr));
        inpEl.classList.toggle('border-slate-300', !state.authModal.regPhoneErr);
      }
      const btnNext = document.getElementById('btn-reg-step1-next');
      if (btnNext) btnNext.disabled = Boolean(state.authModal.regPhoneErr);
    },
    backToRegStep1: () => { clearAuthOtpTimer(); state.authModal.regStep = 1; state.authModal.error = ''; renderAuthModal(); },
    continueGuestCheckout: () => { state.pendingCheckoutAfterAuth = false; closeModal(); openCartModal(); },
    submitCustomerLogin,
    submitRegStep1,
    submitRegStep2,
    submitSendAuthOtp,
    submitVerifyAuthOtp,
    resendCurrentAuthOtp,
    onAuthOtpInput,
    onAuthOtpKey,
    onAuthOtpPaste,
    openAccountSettingsModal,
    onSelectAvatarFile,
    submitUpdateProfile,
    requestEmailOtp,
    onOtpBoxInput,
    onOtpBoxKey,
    onOtpBoxPaste,
    verifyEmailOtp,
    submitChangePin,
    logoutCustomer,
    setReviewRating: (r) => { state.detail.reviewRating = Math.max(1, Math.min(5, Number(r) || 5)); renderMain(); },
    setReviewField: (k, v) => { state.detail[k] = v; },
    submitProductReview,
    setSearch: (q) => {
      state.searchQuery = q;
      const d = document.getElementById('header-search-desktop');
      const m = document.getElementById('header-search-mobile');
      if (d && d.value !== q) d.value = q;
      if (m && m.value !== q) m.value = q;
      if (state.view !== 'catalog') state.view = 'catalog';
      renderMain();
    },
    selectVariant,
    openVariantSheet,
    selectSheetVariant: (skuId) => { state.variantSheet.skuId = skuId; state.variantSheet.qty = 1; renderVariantSheet(); },
    stepSheetQty: (delta) => {
      const prod = getEffectiveProducts().find((p) => p.product_id === state.variantSheet.productId);
      const curVar = prod && (prod.variants || []).find((v) => v.sku_id === state.variantSheet.skuId);
      const maxStok = curVar ? getLiveStock(curVar.sku_id, curVar.stok_tersedia) : 99;
      state.variantSheet.qty = Math.max(1, Math.min(Math.max(1, maxStok), state.variantSheet.qty + delta));
      renderVariantSheet();
    },
    confirmVariantAdd,
    toggleDummyLocal: () => { state.hideDummyLocal = !state.hideDummyLocal; renderMain(); },
    simulateDummyOrderPaid,
    onImgErr,
    addToCart,
    updateCartQty,
    clearCart,
    setDeliveryMethod,
    detectGpsForShipping,
    fetchExpeditionQuotes,
    selectExpeditionQuote,
    submitCheckout,
    downloadQris,
    downloadTrackedQris,
    uploadProof,
    trackSpecificOrder,
    setTrackStatusTab: (tb) => { state.trackStatusTab = tb; renderMain(); },
    openPaymentFromTracked: () => { if (state.trackedOrderData) openPaymentModal(state.trackedOrderData); },
    setChatCategory,
    saveChatIdentity,
    sendChatText,
    sendChatPhoto
  };

  document.addEventListener('DOMContentLoaded', init);
})(window);
