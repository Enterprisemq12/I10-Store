/**
 * I10-Store EMVCo QRIS Dinamis Helper
 * - Mengonversi payload QRIS Statis (Tag 01 = 11) menjadi QRIS Dinamis (Tag 01 = 12)
 * - Menyisipkan Tag 54 (Transaction Amount) tepat sesuai nominal order
 * - Menghitung ulang CRC16-CCITT (Poly 0x1021, Init 0xFFFF) pada Tag 63
 * - Ekspor kartu QRIS berbingkai Maroon-Navy-Gold menjadi file PNG siap unduh
 */
(function (global) {
  'use strict';

  function crc16Ccitt(str) {
    let crc = 0xFFFF;
    for (let i = 0; i < str.length; i++) {
      crc ^= str.charCodeAt(i) << 8;
      for (let j = 0; j < 8; j++) {
        if ((crc & 0x8000) !== 0) {
          crc = ((crc << 1) ^ 0x1021) & 0xFFFF;
        } else {
          crc = (crc << 1) & 0xFFFF;
        }
      }
    }
    return crc.toString(16).toUpperCase().padStart(4, '0');
  }

  function parseEmvTlv(payload) {
    const clean = String(payload || '').trim();
    const tags = [];
    let idx = 0;
    while (idx + 4 <= clean.length) {
      const tag = clean.slice(idx, idx + 2);
      const len = parseInt(clean.slice(idx + 2, idx + 4), 10);
      if (isNaN(len) || idx + 4 + len > clean.length) break;
      const value = clean.slice(idx + 4, idx + 4 + len);
      tags.push({ tag, value });
      idx += 4 + len;
    }
    return tags;
  }

  function buildTlv(tag, value) {
    const valStr = String(value);
    const lenStr = String(valStr.length).padStart(2, '0');
    return tag + lenStr + valStr;
  }

  function convertStaticToDynamic(staticPayload, amount) {
    const raw = String(staticPayload || '').trim();
    if (!raw || raw.indexOf('000201') !== 0) {
      return { ok: false, error: 'Payload MASTER_QRIS_PAYLOAD belum diatur atau tidak berformat EMVCo QRIS.', payload: '' };
    }

    const nominalInt = Math.max(0, Math.round(Number(amount) || 0));
    const tags = parseEmvTlv(raw);
    if (tags.length === 0) {
      return { ok: false, error: 'Gagal mem-parsing TLV EMVCo QRIS.', payload: '' };
    }

    const outTags = [];
    let inserted54 = false;
    const nominalStr = String(nominalInt);

    for (let i = 0; i < tags.length; i++) {
      const t = tags[i];
      if (t.tag === '63') continue; // CRC lama dibuang
      if (t.tag === '54') continue; // Nominal lama dibuang
      if (t.tag === '01') {
        outTags.push({ tag: '01', value: '12' }); // Dynamic QRIS
        continue;
      }
      if (!inserted54 && nominalInt > 0 && Number(t.tag) > 54) {
        outTags.push({ tag: '54', value: nominalStr });
        inserted54 = true;
      }
      outTags.push(t);
    }

    if (!inserted54 && nominalInt > 0) {
      outTags.push({ tag: '54', value: nominalStr });
    }

    const bodyWithoutCrc = outTags.map((t) => buildTlv(t.tag, t.value)).join('') + '6304';
    const crc = crc16Ccitt(bodyWithoutCrc);
    const finalPayload = bodyWithoutCrc + crc;

    const merchantTag = outTags.find((t) => t.tag === '59');
    return {
      ok: true,
      payload: finalPayload,
      crc: crc,
      amount: nominalInt,
      merchantName: merchantTag ? merchantTag.value : 'USAHA MQ12'
    };
  }

  function renderQrToElement(containerEl, payload, size) {
    if (!containerEl) return false;
    containerEl.innerHTML = '';
    if (typeof global.QRCode !== 'function') {
      containerEl.innerHTML = '<div class="text-xs text-rose-600 p-4">Library QRCode belum termuat.</div>';
      return false;
    }
    new global.QRCode(containerEl, {
      text: payload,
      width: size || 220,
      height: size || 220,
      colorDark: '#0f172a',
      colorLight: '#ffffff',
      correctLevel: global.QRCode.CorrectLevel.M
    });
    return true;
  }

  function downloadBrandedQrisPng(opts) {
    const containerEl = opts.containerEl;
    const orderId = String(opts.orderId || 'ORDER').trim();
    const amountLabel = String(opts.amountLabel || 'Rp 0');
    const merchantName = String(opts.merchantName || 'I10 STORE • MQ12').toUpperCase();
    const primary = opts.primary || '#800000';
    const secondary = opts.secondary || '#000080';
    const accent = opts.accent || '#FFD700';

    const qrCanvas = containerEl ? containerEl.querySelector('canvas') : null;
    const qrImg = containerEl ? containerEl.querySelector('img') : null;
    const sourceEl = qrCanvas || qrImg;
    if (!sourceEl) return false;

    const canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 840;
    const ctx = canvas.getContext('2d');

    // Background Gradient Maroon -> Navy
    const grad = ctx.createLinearGradient(0, 0, 640, 840);
    grad.addColorStop(0, primary);
    grad.addColorStop(1, secondary);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 640, 840);

    // Gold Frame Border
    ctx.strokeStyle = accent;
    ctx.lineWidth = 10;
    ctx.strokeRect(20, 20, 600, 800);

    // Header Text
    ctx.fillStyle = accent;
    ctx.font = 'bold 20px Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('QRIS DINAMIS • EKOSISTEM USAHA MQ12', 320, 74);

    ctx.fillStyle = '#FFFFFF';
    ctx.font = 'bold 30px Arial, sans-serif';
    ctx.fillText(merchantName.slice(0, 28), 320, 118);

    // White QR Container
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(110, 150, 420, 420);
    ctx.strokeStyle = accent;
    ctx.lineWidth = 4;
    ctx.strokeRect(110, 150, 420, 420);

    try {
      ctx.drawImage(sourceEl, 135, 175, 370, 370);
    } catch (e) {
      return false;
    }

    // Nominal Box
    ctx.fillStyle = 'rgba(255,255,255,0.14)';
    ctx.fillRect(70, 600, 500, 110);
    ctx.strokeStyle = accent;
    ctx.lineWidth = 2;
    ctx.strokeRect(70, 600, 500, 110);

    ctx.fillStyle = accent;
    ctx.font = 'bold 18px Arial, sans-serif';
    ctx.fillText('TOTAL PEMBAYARAN TEPAT', 320, 636);

    ctx.fillStyle = '#FFFFFF';
    ctx.font = 'bold 36px Arial, sans-serif';
    ctx.fillText(amountLabel, 320, 686);

    // Footer Order ID
    ctx.fillStyle = '#E2E8F0';
    ctx.font = 'bold 18px monospace';
    ctx.fillText('Order ID: ' + orderId, 320, 756);
    ctx.font = '14px Arial, sans-serif';
    ctx.fillText('Scan menggunakan aplikasi E-Wallet / Mobile Banking berlogo QRIS', 320, 790);

    const link = document.createElement('a');
    link.download = 'QRIS_' + orderId.replace(/[^a-zA-Z0-9_-]/g, '_') + '.png';
    link.href = canvas.toDataURL('image/png');
    link.click();
    return true;
  }

  global.I10Qris = {
    crc16Ccitt,
    parseEmvTlv,
    convertStaticToDynamic,
    renderQrToElement,
    downloadBrandedQrisPng
  };
})(window);
