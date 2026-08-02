-- ============================================================
-- قاعدة بيانات: نظام إدارة مخزون السجاد
-- مبنية بناءً على هيكلة البيانات الموجودة في ملف
-- "إدارة_مخزون_السجاد.html" (carpets, tenants, gsheet-url)
-- متوافقة مع MySQL / MariaDB (يمكن تعديلها بسهولة لتعمل على SQLite
-- بحذف ENGINE/CHARSET وتغيير AUTO_INCREMENT إلى AUTOINCREMENT)
-- ============================================================

CREATE DATABASE IF NOT EXISTS carpet_inventory
  CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

USE carpet_inventory;

-- ------------------------------------------------------------
-- جدول المصانع (tenants) — يقابل صفحة "بيانات المُصنع"
-- ------------------------------------------------------------
CREATE TABLE tenants (
    id                VARCHAR(20)  PRIMARY KEY,      -- نفس المعرف المُولَّد في التطبيق (Date.now + random)
    name              VARCHAR(255) NOT NULL,          -- اسم المُصنع
    phone             VARCHAR(20)  NOT NULL,          -- رقم الهاتف
    national_id       VARCHAR(14)  NOT NULL UNIQUE,   -- الرقم القومي (14 رقم)
    registration_date DATE         NOT NULL DEFAULT (CURRENT_DATE), -- تاريخ التسجيل
    created_at        TIMESTAMP    DEFAULT CURRENT_TIMESTAMP,
    updated_at        TIMESTAMP    DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB;

-- ------------------------------------------------------------
-- جدول السجاد (carpets) — يقابل نموذج "إضافة سجادة" وصفحة المخزون
-- ------------------------------------------------------------
CREATE TABLE carpets (
    id                 VARCHAR(20)   PRIMARY KEY,     -- نفس المعرف الداخلي في التطبيق
    carpet_code        VARCHAR(20)   NOT NULL UNIQUE, -- كود السجادة، مثل SGD-0001
    transaction_code    VARCHAR(20)   UNIQUE,          -- كود العملية، مثل OP-0001

    -- بيانات المورد / المصدر
    supplier_name      VARCHAR(255)  NOT NULL,        -- اسم المورّد
    supplier_code       VARCHAR(50),                   -- رقم/كود المورّد (اختياري)
    source_name        VARCHAR(255),                  -- اسم المُسلِّم / الجهة المصدر
    source_quality     ENUM('ممتازة','جيدة','متوسطة') DEFAULT 'ممتازة',
    receiver_name      VARCHAR(255),                  -- اسم الشخص المشتري من المُسلِّم

    -- مواصفات السجادة
    carpet_type        VARCHAR(255),                  -- النوع (يدوي، كليم، موكيت...)
    color              VARCHAR(255)  NOT NULL,
    carpet_size        VARCHAR(100)  NOT NULL,        -- المقاس/الأبعاد كنص، مثل "2×3 متر"
    availability       ENUM('متوفر','كمية محدودة','غير متوفر') DEFAULT 'متوفر',
    details            TEXT,                          -- وصف/ملاحظات إضافية

    -- الكميات والأسعار
    quantity           INT           NOT NULL DEFAULT 1,
    purchase_price     DECIMAL(12,2) NOT NULL DEFAULT 0,   -- سعر الشراء للقطعة
    sell_price         DECIMAL(12,2) NOT NULL DEFAULT 0,   -- سعر البيع للقطعة
    total_amount       DECIMAL(14,2) GENERATED ALWAYS AS (quantity * sell_price) STORED,

    -- الدفع والتحصيل
    payment_method     ENUM('نقدي','تحويل','شيك') DEFAULT 'نقدي',
    collection_method  ENUM('نقدي','تحويل','شيك') DEFAULT 'نقدي',

    -- الصورة
    has_image          BOOLEAN       NOT NULL DEFAULT FALSE,

    -- التاريخ
    transaction_date   DATE          NOT NULL DEFAULT (CURRENT_DATE),

    created_at         TIMESTAMP     DEFAULT CURRENT_TIMESTAMP,
    updated_at         TIMESTAMP     DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

    INDEX idx_carpet_supplier (supplier_name),
    INDEX idx_carpet_availability (availability),
    INDEX idx_carpet_date (transaction_date)
) ENGINE=InnoDB;

-- ------------------------------------------------------------
-- جدول صور السجاد (منفصل لأن الصور base64 كبيرة الحجم،
-- تمامًا كما يخزنها التطبيق في مفتاح منفصل carpet-img:<id>)
-- ------------------------------------------------------------
CREATE TABLE carpet_images (
    carpet_id   VARCHAR(20)  PRIMARY KEY,
    image_data  LONGTEXT     NOT NULL,   -- الصورة بصيغة base64 (Data URL)
    updated_at  TIMESTAMP    DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    FOREIGN KEY (carpet_id) REFERENCES carpets(id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- ------------------------------------------------------------
-- جدول إعدادات التطبيق (لتخزين رابط ربط Google Sheets ونحوه)
-- ------------------------------------------------------------
CREATE TABLE app_settings (
    setting_key    VARCHAR(100) PRIMARY KEY,   -- مثل: gsheet_url
    setting_value  TEXT,
    updated_at     TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB;

-- قيمة افتراضية لرابط جوجل شيت (فارغة، أي غير متصل)
INSERT INTO app_settings (setting_key, setting_value) VALUES ('gsheet_url', '');

-- ------------------------------------------------------------
-- فيو مساعد لعرض إجمالي المخزون وقيمته (اختياري لكنه مفيد للوحة التحكم)
-- ------------------------------------------------------------
CREATE VIEW dashboard_summary AS
SELECT
    COUNT(*)                                   AS total_carpets,
    COALESCE(SUM(quantity), 0)                 AS total_quantity,
    COALESCE(SUM(total_amount), 0)             AS total_sales_value,
    COALESCE(SUM(purchase_price * quantity), 0) AS total_purchase_value,
    SUM(CASE WHEN availability = 'متوفر' THEN 1 ELSE 0 END)        AS available_count,
    SUM(CASE WHEN availability = 'كمية محدودة' THEN 1 ELSE 0 END)  AS limited_count,
    SUM(CASE WHEN availability = 'غير متوفر' THEN 1 ELSE 0 END)    AS unavailable_count
FROM carpets;
