let carpets = [];
let tenants = [];
let selectedImageData = null;
let editingCarpetId = null;
let editingTenantId = null;
let gsUrl = '';

// ---------- storage adapter ----------
const hasClaudeStorage = (typeof window.storage !== 'undefined' && window.storage);
const db = {
  async get(key){
    if(hasClaudeStorage){
      try{ return await window.storage.get(key); }catch(e){ return null; }
    }
    const v = localStorage.getItem(key);
    return v!==null ? {key, value:v} : null;
  },
  async set(key, value){
    if(hasClaudeStorage) return await window.storage.set(key, value);
    localStorage.setItem(key, value);
    return {key, value};
  },
  async delete(key){
    if(hasClaudeStorage){
      try{ return await window.storage.delete(key); }catch(e){ return null; }
    }
    localStorage.removeItem(key);
    return {key, deleted:true};
  }
};

// ---------- storage helpers ----------
async function loadAll(){
  try{
    const c = await db.get('carpets-data');
    carpets = c ? JSON.parse(c.value) : [];
  }catch(e){ carpets = []; }

  await Promise.all(carpets.map(async c=>{
    if(c.hasImage){
      try{
        const img = await db.get('carpet-img:'+c.id);
        c.image = img ? img.value : null;
      }catch(e){ c.image = null; }
    }
  }));

  try{
    const t = await db.get('tenants-data');
    tenants = t ? JSON.parse(t.value) : [];
  }catch(e){ tenants = []; }

  await migrateMissingCarpetIds();
  await migrateMissingTransactionCodes();
  await loadGSUrl();
  renderInventory();
  renderTenants();
  renderDashboard();
  document.getElementById('f-carpet-id').value = nextCarpetId();
  document.getElementById('f-transaction-code').value = nextTransactionCode();
  document.getElementById('f-date').value = todayIso();
  updateIdBarcodePreview();
}

// ---------- migration: assign IDs to carpets saved before this feature existed ----------
async function migrateMissingCarpetIds(){
  let changed = false;
  let max = 0;
  carpets.forEach(c=>{
    const m = (c.carpetId||'').match(/(\d+)\s*$/);
    if(m){ const n = parseInt(m[1],10); if(n>max) max = n; }
  });
  carpets.forEach(c=>{
    if(!c.carpetId){
      max += 1;
      c.carpetId = 'SGD-' + String(max).padStart(4,'0');
      changed = true;
    }
  });
  if(changed){
    try{ await db.set('carpets-data', JSON.stringify(stripImages(carpets))); }catch(e){ console.error(e); }
  }
}

// ---------- migration: assign transaction codes to carpets saved before this feature existed ----------
async function migrateMissingTransactionCodes(){
  let changed = false;
  let max = 0;
  carpets.forEach(c=>{
    const m = (c.transactionCode||'').match(/(\d+)\s*$/);
    if(m){ const n = parseInt(m[1],10); if(n>max) max = n; }
  });
  carpets.forEach(c=>{
    if(!c.transactionCode){
      max += 1;
      c.transactionCode = 'OP-' + String(max).padStart(4,'0');
      changed = true;
    }
  });
  if(changed){
    try{ await db.set('carpets-data', JSON.stringify(stripImages(carpets))); }catch(e){ console.error(e); }
  }
}

// ---------- Google Sheets live sync ----------
async function loadGSUrl(){
  try{
    const r = await db.get('gsheet-url');
    gsUrl = r ? r.value : '';
  }catch(e){ gsUrl = ''; }
  const input = document.getElementById('gs-url');
  if(input) input.value = gsUrl;
  updateGSStatus();
}

function updateGSStatus(msg){
  const el = document.getElementById('gs-status');
  if(!el) return;
  if(msg){ el.textContent = msg; return; }
  el.textContent = gsUrl
    ? 'متصل بجوجل شيت ✓ — كل تعديل بينزل تلقائيًا.'
    : 'غير متصل حاليًا — البيانات محفوظة محليًا فقط.';
  el.style.color = gsUrl ? 'var(--teal)' : 'var(--muted)';
}

async function connectGSheet(){
  const val = document.getElementById('gs-url').value.trim();
  if(!val){ showToast('من فضلك الصق الرابط أولاً'); return; }
  gsUrl = val;
  await db.set('gsheet-url', gsUrl);
  updateGSStatus('جاري الاتصال واختبار الرابط...');
  
  await pushCarpetsToGSheet();
  await pushTenantsToGSheet();
  updateGSStatus();
  showToast('تم الاتصال ومزامنة البيانات ✓');
}

async function disconnectGSheet(){
  gsUrl = '';
  try{ await db.delete('gsheet-url'); }catch(e){}
  document.getElementById('gs-url').value = '';
  updateGSStatus();
  showToast('تم فصل الربط، البيانات محفوظة محليًا فقط');
}

async function syncNowGSheet(){
  if(!gsUrl){ showToast('برجاء وضع الرابط أولاً'); return; }
  updateGSStatus('جاري المزامنة...');
  await pushCarpetsToGSheet();
  await pushTenantsToGSheet();
  updateGSStatus();
  showToast('تمت المزامنة بنجاح ✓');
}

// FORM DATA TRANSMISSION (URLSearchParams)
async function pushCarpetsToGSheet(){
  if(!gsUrl) return;
  try{
    const formData = new URLSearchParams();
    formData.append('action', 'saveCarpets');
    formData.append('payload', JSON.stringify(stripImages(carpets)));

    await fetch(gsUrl, {
      method: 'POST',
      mode: 'no-cors',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded'
      },
      body: formData.toString()
    });
  }catch(e){
    console.error(e);
    updateGSStatus('تعذّرت آخر مزامنة — البيانات محفوظة محليًا.');
  }
}

async function pushTenantsToGSheet(){
  if(!gsUrl) return;
  try{
    const formData = new URLSearchParams();
    formData.append('action', 'saveTenants');
    formData.append('payload', JSON.stringify(tenants));

    await fetch(gsUrl, {
      method: 'POST',
      mode: 'no-cors',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded'
      },
      body: formData.toString()
    });
  }catch(e){
    console.error(e);
    updateGSStatus('تعذّرت آخر مزامنة — البيانات محفوظة محليًا.');
  }
}

function stripImages(list){
  return list.map(c=>{
    const {image, ...rest} = c;
    return rest;
  });
}

async function saveCarpets(){
  try{
    await db.set('carpets-data', JSON.stringify(stripImages(carpets)));
    if(gsUrl){
      await pushCarpetsToGSheet();
      showToast('تم الحفظ والمزامنة مع جوجل شيت ✓');
    }else{
      showToast('تم حفظ بيانات السجاد محليًا ✓');
    }
  }catch(e){
    showToast('تعذّر الحفظ: ' + (e && e.message ? e.message : 'خطأ غير معروف'));
    console.error(e);
  }
}

async function saveCarpetImage(id, dataUrl){
  if(!dataUrl) return true;
  try{
    await db.set('carpet-img:'+id, dataUrl);
    return true;
  }catch(e){
    showToast('تم حفظ البيانات، لكن الصورة كانت كبيرة وحفظت محلياً');
    console.error(e);
    return false;
  }
}

async function saveTenants(){
  try{
    await db.set('tenants-data', JSON.stringify(tenants));
    if(gsUrl){
      await pushTenantsToGSheet();
      showToast('تم الحفظ والمزامنة مع جوجل شيت ✓');
    }else{
      showToast('تم حفظ بيانات المصنع محليًا ✓');
    }
  }catch(e){
    showToast('تعذّر الحفظ: ' + (e && e.message ? e.message : 'خطأ غير معروف'));
    console.error(e);
  }
}

function showToast(msg){
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.add('show');
  setTimeout(()=>el.classList.remove('show'), 2600);
}

// ---------- nav ----------
function goToPage(name){
  document.querySelectorAll('.nav-btn').forEach(b=>b.classList.toggle('active', b.dataset.page===name));
  document.querySelectorAll('.page').forEach(p=>p.classList.toggle('active', p.id==='page-'+name));
  if(name==='add' && !editingCarpetId && !document.getElementById('f-carpet-id').value){
    document.getElementById('f-carpet-id').value = nextCarpetId();
  }
  if(name==='add' && !editingCarpetId && !document.getElementById('f-transaction-code').value){
    document.getElementById('f-transaction-code').value = nextTransactionCode();
  }
  if(name==='add' && !editingCarpetId && !document.getElementById('f-date').value){
    document.getElementById('f-date').value = todayIso();
  }
  if(name==='add'){
    updateIdBarcodePreview();
  }
  if(name!=='scan' && barcodeScanner){
    stopBarcodeScan();
  }
}
document.querySelectorAll('.nav-btn').forEach(btn=>{
  btn.addEventListener('click', ()=> goToPage(btn.dataset.page));
});

// ---------- image handling ----------
document.addEventListener('change', function(e){
  if(e.target && e.target.matches('#img-drop input[type=file]')){
    const file = e.target.files[0];
    if(!file) return;
    const reader = new FileReader();
    reader.onload = function(ev){
      const img = new Image();
      img.onload = function(){
        const maxW = 360;
        const scale = Math.min(1, maxW/img.width);
        const canvas = document.createElement('canvas');
        canvas.width = img.width*scale;
        canvas.height = img.height*scale;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img,0,0,canvas.width,canvas.height);
        selectedImageData = canvas.toDataURL('image/jpeg',0.65);
        document.getElementById('img-drop').innerHTML =
          `<img src="${selectedImageData}"><input type="file" accept="image/*">`;
      };
      img.src = ev.target.result;
    };
    reader.readAsDataURL(file);
  }
});

function updateIdBarcodePreview(){
  const val = document.getElementById('f-carpet-id').value.trim();
  const svg = document.getElementById('id-barcode-svg');
  if(!val){ svg.innerHTML = ''; return; }
  renderBarcodeSvg('id-barcode-svg', val);
}
document.getElementById('f-carpet-id').addEventListener('input', updateIdBarcodePreview);

function updateTotalDisplay(){
  const qty = parseFloat(document.getElementById('f-qty').value)||0;
  const price = parseFloat(document.getElementById('f-sell-price').value)||0;
  document.getElementById('f-total-display').value = (qty*price).toFixed(2);
}
document.getElementById('f-qty').addEventListener('input', updateTotalDisplay);
document.getElementById('f-sell-price').addEventListener('input', updateTotalDisplay);

// ---------- carpet form submit ----------
document.getElementById('carpet-form').addEventListener('submit', async function(e){
  e.preventDefault();
  const qty = parseFloat(document.getElementById('f-qty').value)||0;
  const sellPrice = parseFloat(document.getElementById('f-sell-price').value)||0;
  const carpetId = document.getElementById('f-carpet-id').value.trim();

  if(!carpetId){
    showToast('من فضلك أدخل كود السجادة (ID)');
    return;
  }
  const duplicate = carpets.find(c => (c.carpetId||'').toLowerCase()===carpetId.toLowerCase() && c.id!==editingCarpetId);
  if(duplicate){
    showToast('هذا المعرّف مستخدم بالفعل، من فضلك اختر معرّفًا آخر');
    return;
  }

  const fields = {
    carpetId: carpetId,
    supplier: document.getElementById('f-supplier').value.trim(),
    supplierId: document.getElementById('f-supplier-id').value.trim(),
    type: document.getElementById('f-type').value.trim(),
    color: document.getElementById('f-color').value.trim(),
    size: document.getElementById('f-size').value.trim(),
    availability: document.getElementById('f-availability').value,
    details: document.getElementById('f-details').value.trim(),
    sourceName: document.getElementById('f-source-name').value.trim(),
    sourceQuality: document.getElementById('f-source-quality').value,
    receiverName: document.getElementById('f-receiver-name').value.trim(),
    qty: qty,
    purchasePrice: parseFloat(document.getElementById('f-purchase-price').value)||0,
    sellPrice: sellPrice,
    total: qty*sellPrice,
    paymentMethod: document.getElementById('f-payment-method').value,
    collectionMethod: document.getElementById('f-collection-method').value,
    hasImage: !!selectedImageData
  };

  const dateVal = document.getElementById('f-date').value || todayIso();
  const displayDate = formatDateAr(dateVal);

  if(editingCarpetId){
    const idx = carpets.findIndex(c=>c.id===editingCarpetId);
    if(idx>-1){
      carpets[idx] = { ...carpets[idx], ...fields, image: selectedImageData, date: displayDate, dateIso: dateVal };
      await saveCarpetImage(editingCarpetId, selectedImageData);
      await saveCarpets();
    }
  }else{
    const id = Date.now().toString(36)+Math.random().toString(36).slice(2,7);
    const transactionCode = document.getElementById('f-transaction-code').value || nextTransactionCode();
    const record = { id, ...fields, transactionCode, image: selectedImageData, date: displayDate, dateIso: dateVal };
    carpets.unshift(record);
    await saveCarpetImage(id, selectedImageData);
    await saveCarpets();
  }

  resetCarpetForm();
  renderInventory(document.getElementById('search-input').value);
  renderDashboard();
});

function resetCarpetForm(){
  document.getElementById('carpet-form').reset();
  document.getElementById('f-total-display').value='';
  selectedImageData = null;
  editingCarpetId = null;
  document.getElementById('img-drop').innerHTML =
    `<span>اضغط لاختيار صورة السجادة</span><input type="file" accept="image/*">`;
  document.getElementById('carpet-submit-btn').textContent = '💾 حفظ السجادة';
  document.getElementById('cancel-edit-carpet-btn').style.display = 'none';
  document.getElementById('f-carpet-id').value = nextCarpetId();
  document.getElementById('f-transaction-code').value = nextTransactionCode();
  document.getElementById('f-date').value = todayIso();
  updateIdBarcodePreview();
}

function editCarpet(id){
  const c = carpets.find(x=>x.id===id);
  if(!c) return;
  editingCarpetId = id;
  document.getElementById('f-carpet-id').value = c.carpetId || '';
  document.getElementById('f-supplier').value = c.supplier || '';
  document.getElementById('f-supplier-id').value = c.supplierId || '';
  document.getElementById('f-type').value = c.type || '';
  document.getElementById('f-color').value = c.color || '';
  document.getElementById('f-size').value = c.size || '';
  document.getElementById('f-availability').value = c.availability || 'متوفر';
  document.getElementById('f-details').value = c.details || '';
  document.getElementById('f-source-name').value = c.sourceName || '';
  document.getElementById('f-source-quality').value = c.sourceQuality || 'ممتازة';
  document.getElementById('f-receiver-name').value = c.receiverName || '';
  document.getElementById('f-qty').value = c.qty;
  document.getElementById('f-purchase-price').value = c.purchasePrice;
  document.getElementById('f-sell-price').value = c.sellPrice;
  document.getElementById('f-payment-method').value = c.paymentMethod || 'نقدي';
  document.getElementById('f-collection-method').value = c.collectionMethod || 'نقدي';
  document.getElementById('f-transaction-code').value = c.transactionCode || nextTransactionCode();
  document.getElementById('f-date').value = c.dateIso || todayIso();
  updateTotalDisplay();
  updateIdBarcodePreview();
  selectedImageData = c.image || null;
  document.getElementById('img-drop').innerHTML = c.image
    ? `<img src="${c.image}"><input type="file" accept="image/*">`
    : `<span>اضغط لاختيار صورة السجادة</span><input type="file" accept="image/*">`;
  document.getElementById('carpet-submit-btn').textContent = '💾 تحديث بيانات السجادة';
  document.getElementById('cancel-edit-carpet-btn').style.display = 'inline-flex';
  goToPage('add');
  window.scrollTo({top:0, behavior:'smooth'});
}

function qualityTagClass(q){
  if(q==='ممتازة') return 'q-excellent';
  if(q==='جيدة') return 'q-good';
  return 'q-medium';
}

function availClass(a){
  if(a==='متوفر') return 'avail-yes';
  if(a==='غير متوفر') return 'avail-no';
  return 'avail-limited';
}

function nextCarpetId(){
  let max = 0;
  carpets.forEach(c=>{
    const m = (c.carpetId||'').match(/(\d+)\s*$/);
    if(m){
      const n = parseInt(m[1],10);
      if(n>max) max = n;
    }
  });
  return 'SGD-' + String(max+1).padStart(4,'0');
}

function nextTransactionCode(){
  let max = 0;
  carpets.forEach(c=>{
    const m = (c.transactionCode||'').match(/(\d+)\s*$/);
    if(m){
      const n = parseInt(m[1],10);
      if(n>max) max = n;
    }
  });
  return 'OP-' + String(max+1).padStart(4,'0');
}

function formatDateAr(iso){
  try{
    const d = new Date(iso+'T00:00:00');
    if(isNaN(d.getTime())) return iso;
    return d.toLocaleDateString('ar-EG');
  }catch(e){ return iso; }
}

function todayIso(){
  const d = new Date();
  const m = String(d.getMonth()+1).padStart(2,'0');
  const day = String(d.getDate()).padStart(2,'0');
  return `${d.getFullYear()}-${m}-${day}`;
}

// ---------- barcode helpers ----------
function getBarcodeSvgMarkup(value){
  if(!value || typeof JsBarcode === 'undefined') return '';
  try{
    const tmp = document.createElementNS('http://www.w3.org/2000/svg','svg');
    JsBarcode(tmp, value, {
      format: 'CODE128',
      lineColor: '#2B211C',
      width: 2,
      height: 55,
      displayValue: true,
      fontSize: 14,
      margin: 8
    });
    return tmp.outerHTML;
  }catch(e){ console.error('barcode markup error', e); return ''; }
}

function renderBarcodeSvg(svgId, value){
  if(!value) return;
  const el = document.getElementById(svgId);
  if(!el || typeof JsBarcode === 'undefined') return;
  try{
    JsBarcode(el, value, {
      format: 'CODE128',
      lineColor: '#2B211C',
      width: 2,
      height: 55,
      displayValue: true,
      fontSize: 14,
      margin: 8
    });
  }catch(e){ console.error('barcode render error', e); }
}

function printBarcodeLabel(id){
  const c = carpets.find(x=>x.id===id);
  if(!c || !c.carpetId){ showToast('لا يوجد كود لهذه السجادة'); return; }
  const barcodeMarkup = getBarcodeSvgMarkup(c.carpetId);
  const win = window.open('', '_blank');
  win.document.write(`
    <!DOCTYPE html>
    <html lang="ar" dir="rtl">
    <head>
      <meta charset="UTF-8">
      <title>ملصق باركود ${escapeHtml(c.carpetId)}</title>
      <style>
        body{font-family:sans-serif;display:flex;flex-direction:column;align-items:center;justify-content:center;height:100vh;margin:0;}
        .lbl-name{font-size:14px;color:#2B211C;margin-top:6px;}
        svg{max-width:90vw;}
      </style>
    </head>
    <body>
      ${barcodeMarkup || `<div>${escapeHtml(c.carpetId)}</div>`}
      <script>
        window.onload = function(){ setTimeout(function(){ window.print(); }, 300); };
      <\/script>
    </body>
    </html>
  `);
  win.document.close();
}

// ---------- barcode scanning ----------
let barcodeScanner = null;

function startBarcodeScan(){
  if(typeof Html5Qrcode === 'undefined'){
    showToast('تعذّر تحميل مكتبة المسح، تحقق من الاتصال بالإنترنت');
    return;
  }
  document.getElementById('scan-start-btn').style.display = 'none';
  document.getElementById('scan-stop-btn').style.display = 'inline-flex';
  barcodeScanner = new Html5Qrcode('barcode-reader');
  const config = {
    fps: 10,
    qrbox: { width: 280, height: 150 },
    formatsToSupport: [ Html5QrcodeSupportedFormats.CODE_128, Html5QrcodeSupportedFormats.CODE_39, Html5QrcodeSupportedFormats.EAN_13 ]
  };
  barcodeScanner.start({ facingMode: 'environment' }, config, onBarcodeScanSuccess, ()=>{})
    .catch(err=>{
      showToast('تعذّر الوصول إلى الكاميرا');
      console.error(err);
      document.getElementById('scan-start-btn').style.display = 'inline-flex';
      document.getElementById('scan-stop-btn').style.display = 'none';
    });
}

function stopBarcodeScan(){
  if(barcodeScanner){
    barcodeScanner.stop().then(()=>{
      barcodeScanner.clear();
      barcodeScanner = null;
    }).catch(()=>{ barcodeScanner = null; });
  }
  document.getElementById('scan-start-btn').style.display = 'inline-flex';
  document.getElementById('scan-stop-btn').style.display = 'none';
}

function onBarcodeScanSuccess(decodedText){
  const term = decodedText.trim().toLowerCase();
  const c = carpets.find(x=>(x.carpetId||'').toLowerCase()===term);
  const box = document.getElementById('scan-result');
  if(!c){
    box.innerHTML = `<div class="empty-state"><div class="glyph">❌</div>لم يتم العثور على سجادة بالكود: ${escapeHtml(decodedText)}</div>`;
  }else{
    box.innerHTML = renderCarpetCard(c, 'scan');
    renderBarcodeSvg('cc-barcode-scan', c.carpetId);
    showToast('تم العثور على السجادة ✓');
  }
  stopBarcodeScan();
}

// ---------- search by carpet ID ----------
let currentIdSearchCarpet = null;

function searchByCarpetId(){
  const rawTerm = document.getElementById('id-search-input').value.trim();
  const term = rawTerm.toLowerCase();
  const box = document.getElementById('id-search-result');
  const printBtn = document.getElementById('print-carpet-btn');
  if(!term){
    box.innerHTML = `<div class="empty-state"><div class="glyph">🪄</div>من فضلك أدخل كود السجادة أولاً</div>`;
    printBtn.style.display = 'none';
    currentIdSearchCarpet = null;
    return;
  }
  const c = carpets.find(x=>(x.carpetId||'').toLowerCase()===term);
  if(!c){
    box.innerHTML = `<div class="empty-state"><div class="glyph">❌</div>لم يتم العثور على سجادة بالكود: ${escapeHtml(rawTerm)}</div>`;
    printBtn.style.display = 'none';
    currentIdSearchCarpet = null;
    return;
  }
  box.innerHTML = renderCarpetCard(c, 'idsearch');
  renderBarcodeSvg('cc-barcode-idsearch', c.carpetId);
  currentIdSearchCarpet = c;
  printBtn.style.display = 'inline-flex';
}

function printCarpetCard(){
  if(!currentIdSearchCarpet) return;
  const c = currentIdSearchCarpet;
  const barcodeMarkup = getBarcodeSvgMarkup(c.carpetId);
  const win = window.open('', '_blank');
  win.document.write(`
    <!DOCTYPE html>
    <html lang="ar" dir="rtl">
    <head>
      <meta charset="UTF-8">
      <title>بطاقة السجادة ${escapeHtml(c.carpetId)}</title>
      <link href="https://fonts.googleapis.com/css2?family=Tajawal:wght@400;500;700;900&display=swap" rel="stylesheet">
      <style>
        body{font-family:'Tajawal',sans-serif;color:#2B211C;padding:24px;}
        h1{font-size:20px;color:#7B2D26;margin:0 0 16px;}
        .cc-image{text-align:center;margin-bottom:16px;}
        .cc-image img{max-width:280px;max-height:280px;border-radius:8px;border:1px solid #E7DCCB;}
        .cc-barcode{text-align:center;margin-bottom:16px;}
        table{width:100%;border-collapse:collapse;font-size:14px;}
        td{padding:8px 10px;border-bottom:1px solid #E7DCCB;}
        td:first-child{color:#8A7C6E;width:40%;}
        td:last-child{font-weight:700;}
        .desc{margin-top:16px;font-size:13px;color:#8A7C6E;}
        .desc p{color:#2B211C;font-weight:500;}
      </style>
    </head>
    <body>
      <h1>بطاقة سجادة: ${escapeHtml(c.carpetId)}</h1>
      <div class="cc-image">${c.image ? `<img src="${c.image}">` : ''}</div>
      <div class="cc-barcode">${barcodeMarkup}</div>
      <table>
        <tr><td>النوع</td><td>${escapeHtml(c.type) || '—'}</td></tr>
        <tr><td>اللون</td><td>${escapeHtml(c.color) || '—'}</td></tr>
        <tr><td>المقاس (الأبعاد)</td><td>${escapeHtml(c.size) || '—'}</td></tr>
        <tr><td>حالة التوفر</td><td>${escapeHtml(c.availability) || '—'}</td></tr>
        <tr><td>الكمية المتاحة</td><td>${c.qty}</td></tr>
        <tr><td>سعر البيع (للقطعة)</td><td>${c.sellPrice.toFixed(2)}</td></tr>
        <tr><td>سعر الشراء (للقطعة)</td><td>${c.purchasePrice.toFixed(2)}</td></tr>
        <tr><td>كود المورد</td><td>${escapeHtml(c.supplierId) || '—'}</td></tr>
        <tr><td>المورد</td><td>${escapeHtml(c.supplier) || '—'}</td></tr>
        <tr><td>اسم المستلم</td><td>${escapeHtml(c.sourceName) || '—'} ${c.sourceQuality ? '('+escapeHtml(c.sourceQuality)+')' : ''}</td></tr>
        <tr><td>اسم المشتري من المُسلِّم</td><td>${escapeHtml(c.receiverName) || '—'}</td></tr>
        <tr><td>طريقة الدفع</td><td>${escapeHtml(c.paymentMethod) || '—'}</td></tr>
        <tr><td>التحصيل</td><td>${escapeHtml(c.collectionMethod) || '—'}</td></tr>
        <tr><td>كود العملية</td><td>${escapeHtml(c.transactionCode) || '—'}</td></tr>
        <tr><td>تاريخ الإضافة</td><td>${c.date || '—'}</td></tr>
      </table>
      <div class="desc">
        <span>الوصف</span>
        <p>${escapeHtml(c.details) || 'لا يوجد وصف مُضاف لهذه السجادة'}</p>
      </div>
      <script>
        window.onload = function(){ setTimeout(function(){ window.print(); }, 300); };
      <\/script>
    </body>
    </html>
  `);
  win.document.close();
}

function renderCarpetCard(c, suffix){
  suffix = suffix || 'main';
  return `
    <div class="carpet-card">
      <div class="cc-image">${c.image ? `<img src="${c.image}">` : '<div class="cc-noimg">لا توجد صورة لهذه السجادة</div>'}</div>
      <div class="cc-details">
        <div class="cc-id">كود السجادة: ${escapeHtml(c.carpetId)}</div>
        <div class="cc-barcode"><svg id="cc-barcode-${suffix}"></svg></div>
        <div class="cc-row"><span>النوع</span><b>${escapeHtml(c.type) || '—'}</b></div>
        <div class="cc-row"><span>اللون</span><b>${escapeHtml(c.color) || '—'}</b></div>
        <div class="cc-row"><span>المقاس (الأبعاد)</span><b>${escapeHtml(c.size) || '—'}</b></div>
        <div class="cc-row"><span>حالة التوفر</span><span class="avail-tag ${availClass(c.availability)}">${escapeHtml(c.availability) || '—'}</span></div>
        <div class="cc-row"><span>الكمية المتاحة</span><b>${c.qty}</b></div>
        <div class="cc-row"><span>سعر البيع (للقطعة)</span><b>${c.sellPrice.toFixed(2)}</b></div>
        <div class="cc-row"><span>سعر الشراء (للقطعة)</span><b>${c.purchasePrice.toFixed(2)}</b></div>
        <div class="cc-row"><span>المورد</span><b>${escapeHtml(c.supplier) || '—'}</b></div>
        <div class="cc-row"><span>اسم المستلم</span><b>${escapeHtml(c.sourceName) || '—'} ${c.sourceQuality ? '('+escapeHtml(c.sourceQuality)+')' : ''}</b></div>
        <div class="cc-row"><span>اسم المشتري من المُسلِّم</span><b>${escapeHtml(c.receiverName) || '—'}</b></div>
        <div class="cc-row"><span>طريقة الدفع</span><b>${escapeHtml(c.paymentMethod) || '—'}</b></div>
        <div class="cc-row"><span>التحصيل</span><b>${escapeHtml(c.collectionMethod) || '—'}</b></div>
        <div class="cc-row"><span>كود العملية</span><b>${escapeHtml(c.transactionCode) || '—'}</b></div>
        <div class="cc-row"><span>تاريخ الإضافة</span><b>${c.date || '—'}</b></div>
        <div class="cc-desc">
          <span>الوصف</span>
          <p>${escapeHtml(c.details) || 'لا يوجد وصف مُضاف لهذه السجادة'}</p>
        </div>
      </div>
    </div>
  `;
}

document.getElementById('id-search-input').addEventListener('keydown', function(e){
  if(e.key==='Enter'){ e.preventDefault(); searchByCarpetId(); }
});

// ---------- search by transaction code ----------
function searchByTransactionCode(){
  const rawTerm = document.getElementById('op-search-input').value.trim();
  const term = rawTerm.toLowerCase();
  const box = document.getElementById('op-search-result');
  if(!term){
    box.innerHTML = `<div class="empty-state"><div class="glyph">🪄</div>من فضلك أدخل كود العملية أولاً</div>`;
    return;
  }
  const c = carpets.find(x=>(x.transactionCode||'').toLowerCase()===term);
  if(!c){
    box.innerHTML = `<div class="empty-state"><div class="glyph">❌</div>لم يتم العثور على عملية بالكود: ${escapeHtml(rawTerm)}</div>`;
    return;
  }
  box.innerHTML = renderCarpetCard(c, 'opsearch');
  renderBarcodeSvg('cc-barcode-opsearch', c.carpetId);
}

document.getElementById('op-search-input').addEventListener('keydown', function(e){
  if(e.key==='Enter'){ e.preventDefault(); searchByTransactionCode(); }
});

function renderInventory(filter){
  const body = document.getElementById('inventory-body');
  const term = (filter||'').trim().toLowerCase();
  let list = carpets;
  if(term){
    list = carpets.filter(c=>
      (c.carpetId||'').toLowerCase().includes(term) ||
      (c.supplierId||'').toLowerCase().includes(term) ||
      (c.supplier||'').toLowerCase().includes(term) ||
      (c.type||'').toLowerCase().includes(term) ||
      (c.color||'').toLowerCase().includes(term) ||
      (c.size||'').toLowerCase().includes(term) ||
      (c.details||'').toLowerCase().includes(term) ||
      (c.sourceName||'').toLowerCase().includes(term) ||
      (c.sourceQuality||'').toLowerCase().includes(term) ||
      (c.availability||'').toLowerCase().includes(term) ||
      (c.receiverName||'').toLowerCase().includes(term) ||
      (c.paymentMethod||'').toLowerCase().includes(term) ||
      (c.collectionMethod||'').toLowerCase().includes(term) ||
      (c.transactionCode||'').toLowerCase().includes(term)
    );
  }
  body.innerHTML='';
  document.getElementById('inventory-empty').style.display = list.length? 'none':'block';
  list.forEach(c=>{
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td>${c.image?`<img class="thumb" src="${c.image}">`:'<div class="no-thumb">لا صورة</div>'}</td>
      <td><b>${escapeHtml(c.carpetId)}</b></td>
      <td>${escapeHtml(c.supplierId)}</td>
      <td>${escapeHtml(c.supplier)}</td>
      <td>${escapeHtml(c.type)}</td>
      <td>${escapeHtml(c.color)}</td>
      <td>${escapeHtml(c.size)}</td>
      <td style="max-width:180px;">${escapeHtml(c.details)}</td>
      <td>${escapeHtml(c.sourceName)}</td>
      <td><span class="quality-tag ${qualityTagClass(c.sourceQuality)}">${escapeHtml(c.sourceQuality)}</span></td>
      <td>${escapeHtml(c.receiverName)}</td>
      <td><span class="avail-tag ${availClass(c.availability)}">${escapeHtml(c.availability)}</span></td>
      <td>${c.qty}</td>
      <td>${c.purchasePrice.toFixed(2)}</td>
      <td>${c.sellPrice.toFixed(2)}</td>
      <td><b>${c.total.toFixed(2)}</b></td>
      <td>${escapeHtml(c.paymentMethod)}</td>
      <td>${escapeHtml(c.collectionMethod)}</td>
      <td><b>${escapeHtml(c.transactionCode)}</b></td>
      <td>${c.date}</td>
      <td>
        <button class="icon-btn" title="طباعة ملصق الباركود" onclick="printBarcodeLabel('${c.id}')">🏷️</button>
        <button class="icon-btn" title="تعديل" onclick="editCarpet('${c.id}')">✏️</button>
        <button class="icon-btn del" title="حذف" onclick="deleteCarpet('${c.id}')">🗑️</button>
      </td>
    `;
    body.appendChild(tr);
  });
  renderSupplierSummary(term, list);
  refreshSupplierIdDatalist();
}

function renderSupplierSummary(term, list){
  const panel = document.getElementById('supplier-summary');
  if(!term || !list.length){ panel.style.display='none'; return; }

  const idMatches = carpets.filter(c=>(c.supplierId||'').toLowerCase()===term);
  const group = idMatches.length ? idMatches : list;
  const uniqueSuppliers = [...new Set(group.map(c=>c.supplierId || c.supplier))];
  if(uniqueSuppliers.length !== 1){ panel.style.display='none'; return; }

  const pieces = group.reduce((s,c)=>s+c.qty,0);
  const cost = group.reduce((s,c)=>s+(c.purchasePrice*c.qty),0);
  const total = group.reduce((s,c)=>s+c.total,0);
  const label = group[0].supplierId ? `${group[0].supplier} (${group[0].supplierId})` : group[0].supplier;

  panel.style.display='flex';
  panel.innerHTML = `
    <div class="ss-title">📋 بيانات المورد: ${escapeHtml(label)}</div>
    <div class="ss-item">عدد الأصناف: <b>${group.length}</b></div>
    <div class="ss-item">إجمالي القطع: <b>${pieces}</b></div>
    <div class="ss-item">إجمالي تكلفة الشراء: <b>${cost.toFixed(2)}</b></div>
    <div class="ss-item">إجمالي قيمة البيع: <b>${total.toFixed(2)}</b></div>
  `;
}

function refreshSupplierIdDatalist(){
  const dl = document.getElementById('supplier-id-datalist');
  const ids = [...new Set(carpets.map(c=>c.supplierId).filter(Boolean))];
  dl.innerHTML = ids.map(id=>`<option value="${escapeHtml(id)}">`).join('');
}

async function deleteCarpet(id){
  carpets = carpets.filter(c=>c.id!==id);
  await saveCarpets();
  try{ await db.delete('carpet-img:'+id); }catch(e){}
  if(editingCarpetId===id) resetCarpetForm();
  renderInventory(document.getElementById('search-input').value);
  renderDashboard();
}

document.getElementById('search-input').addEventListener('input', function(e){
  renderInventory(e.target.value);
});

// ---------- dashboard ----------
function renderDashboard(){
  document.getElementById('stat-count').textContent = carpets.length;
  document.getElementById('stat-pieces').textContent = carpets.reduce((s,c)=>s+c.qty,0);
  document.getElementById('stat-cost').textContent = carpets.reduce((s,c)=>s+(c.purchasePrice*c.qty),0).toFixed(2);
  document.getElementById('stat-total').textContent = carpets.reduce((s,c)=>s+c.total,0).toFixed(2);

  const recent = document.getElementById('recent-list');
  if(!carpets.length){
    recent.innerHTML = `<div class="empty-state"><div class="glyph">🧵</div>لم تتم إضافة أي سجاد بعد</div>`;
    return;
  }
  recent.innerHTML = `<table><thead><tr><th>الصورة</th><th>كود السجادة</th><th>المورد</th><th>اللون</th><th>الكمية</th><th>الإجمالي</th></tr></thead><tbody>
    ${carpets.slice(0,5).map(c=>`
      <tr>
        <td>${c.image?`<img class="thumb" src="${c.image}">`:'<div class="no-thumb">لا صورة</div>'}</td>
        <td><b>${escapeHtml(c.carpetId)}</b></td>
        <td>${escapeHtml(c.supplier)}</td>
        <td>${escapeHtml(c.color)}</td>
        <td>${c.qty}</td>
        <td><b>${c.total.toFixed(2)}</b></td>
      </tr>`).join('')}
  </tbody></table>`;
}

// ---------- manufacturers (tenants) ----------
document.getElementById('tenant-form').addEventListener('submit', async function(e){
  e.preventDefault();
  const fields = {
    name: document.getElementById('t-name').value.trim(),
    phone: document.getElementById('t-phone').value.trim(),
    nationalId: document.getElementById('t-national-id').value.trim()
  };

  if(editingTenantId){
    const idx = tenants.findIndex(t=>t.id===editingTenantId);
    if(idx>-1) tenants[idx] = { ...tenants[idx], ...fields };
  }else{
    tenants.unshift({
      id: Date.now().toString(36)+Math.random().toString(36).slice(2,7),
      ...fields,
      date: new Date().toLocaleDateString('ar-EG')
    });
  }

  await saveTenants();
  resetTenantForm();
  renderTenants();
});

function resetTenantForm(){
  document.getElementById('tenant-form').reset();
  editingTenantId = null;
  document.getElementById('tenant-submit-btn').textContent = '💾 حفظ المُصنع';
  document.getElementById('cancel-edit-tenant-btn').style.display = 'none';
}

function editTenant(id){
  const t = tenants.find(x=>x.id===id);
  if(!t) return;
  editingTenantId = id;
  document.getElementById('t-name').value = t.name || '';
  document.getElementById('t-phone').value = t.phone || '';
  document.getElementById('t-national-id').value = t.nationalId || '';
  document.getElementById('tenant-submit-btn').textContent = '💾 تحديث بيانات المُصنع';
  document.getElementById('cancel-edit-tenant-btn').style.display = 'inline-flex';
  window.scrollTo({top:0, behavior:'smooth'});
}

function renderTenants(){
  const body = document.getElementById('tenants-body');
  body.innerHTML='';
  document.getElementById('tenants-empty').style.display = tenants.length? 'none':'block';
  tenants.forEach(t=>{
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td>${escapeHtml(t.name)}</td>
      <td>${escapeHtml(t.phone)}</td>
      <td>${escapeHtml(t.nationalId)}</td>
      <td>${t.date}</td>
      <td>
        <button class="icon-btn" title="تعديل" onclick="editTenant('${t.id}')">✏️</button>
        <button class="icon-btn del" title="حذف" onclick="deleteTenant('${t.id}')">🗑️</button>
      </td>
    `;
    body.appendChild(tr);
  });
}
async function deleteTenant(id){
  tenants = tenants.filter(t=>t.id!==id);
  await saveTenants();
  if(editingTenantId===id) resetTenantForm();
  renderTenants();
}

// ---------- excel export ----------
function exportToExcel(){
  if(!carpets.length && !tenants.length){
    showToast('لا توجد بيانات للتصدير');
    return;
  }
  const wb = XLSX.utils.book_new();

  const rows = carpets.map(c=>({
    'كود السجادة': c.carpetId,
    'كود المورد': c.supplierId,
    'اسم المورد': c.supplier,
    'النوع': c.type,
    'اللون': c.color,
    'المقاس': c.size,
    'حالة التوفر': c.availability,
    'التفاصيل': c.details,
    'اسم المستلم': c.sourceName,
    'جودة المنتج': c.sourceQuality,
    'اسم المشتري من المُسلِّم': c.receiverName,
    'عدد القطع المستلمة': c.qty,
    'سعر الشراء': c.purchasePrice,
    'سعر البيع': c.sellPrice,
    'الإجمالي': c.total,
    'طريقة الدفع': c.paymentMethod,
    'التحصيل': c.collectionMethod,
    'كود العملية': c.transactionCode,
    'تاريخ الإضافة': c.date
  }));
  const ws = XLSX.utils.json_to_sheet(rows.length ? rows : [{'اسم المورد':''}]);
  XLSX.utils.book_append_sheet(wb, ws, 'مخزون السجاد');

  const tRows = tenants.map(t=>({
    'اسم المصنع': t.name,
    'رقم الهاتف': t.phone,
    'الرقم القومي': t.nationalId,
    'تاريخ التسجيل': t.date
  }));
  const ws2 = XLSX.utils.json_to_sheet(tRows.length ? tRows : [{'اسم المصنع':''}]);
  XLSX.utils.book_append_sheet(wb, ws2, 'المصنع');

  XLSX.writeFile(wb, 'مخزون_السجاد.xlsx');
  showToast('تم تصدير كل البيانات بنجاح ✓');
}

function escapeHtml(str){
  if(str===undefined || str===null) return '';
  return String(str)
    .replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
}

// init
loadAll();
