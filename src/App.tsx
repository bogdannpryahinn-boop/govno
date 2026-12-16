/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { playIntroSound } from './audio';

// =====================================================================
// КОНФИГУРАЦИЯ ССЫЛОК И БРЕНДА
// =====================================================================
export const TELEGRAM_USERNAME = "INFINE_SERVICE"; // Менеджер для заказов в ЛС
export const TELEGRAM_CHANNEL_URL = "https://t.me/infinego"; // Ссылка на канал (шапка справа)
export const PINTEREST_URL = "https://pin.it/4J44ZGHI9"; // Ссылка на Pinterest (шапка слева)
export const BRAND_NAME = "INFINEGO";
export const PANTS_DROP_TARGET_MS = new Date("2026-12-20T20:00:00+03:00").getTime();

function getDropCountdown(targetMs: number) {
  const diff = Math.max(0, targetMs - Date.now());
  if (diff <= 0) {
    return { days: '00', hours: '00', minutes: '00', seconds: '00', isLive: true };
  }
  const totalSeconds = Math.floor(diff / 1000);
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return {
    days: String(days).padStart(2, '0'),
    hours: String(hours).padStart(2, '0'),
    minutes: String(minutes).padStart(2, '0'),
    seconds: String(seconds).padStart(2, '0'),
    isLive: false,
  };
}

export interface ProductItem {
  id: string;
  title: string;
  price: string;
  image: string;
  images?: string[];
  video?: string;
  measurements: { label: string; value: string }[];
  category?: string;
}

export function safeMediaUrl(raw?: string): string {
  if (!raw || typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) return trimmed;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (/^data:image\/(png|jpeg|jpg|webp|gif);base64,/i.test(trimmed)) return trimmed;
  return '';
}

export function getProductImages(item: ProductItem): string[] {
  const list: string[] = [];
  if (Array.isArray(item.images)) {
    for (const img of item.images) {
      const safe = safeMediaUrl(img);
      if (safe && !list.includes(safe)) {
        list.push(safe);
      }
    }
  }
  const primary = safeMediaUrl(item.image);
  if (primary && !list.includes(primary)) {
    list.unshift(primary);
  }
  return list;
}

// =====================================================================
// ГРУППЫ КАТАЛОГА (МЕНЮ)
// =====================================================================
export interface CategoryGroup {
  id: string;
  tag: string;
  label: string;
  keywords: string[];
}

export const CATEGORIES: CategoryGroup[] = [
  { id: 'all', tag: '#ALL', label: 'ВСЕ ВЕЩИ', keywords: [] },
  { id: 'scarf', tag: '#SCARF', label: 'ШАРФЫ', keywords: ['scarf', 'шарф', 'снуд', 'палантин'] },
  { id: 'jacket', tag: '#JACKET', label: 'КУРТКИ / БОМБЕРЫ', keywords: ['jacket', 'куртка', 'bomber', 'бомбер', 'parka', 'парка', 'blazer', 'пиджак', 'coat', 'пальто', 'пуховик', 'ветровка', 'puffer'] },
  { id: 'bag', tag: '#BAG', label: 'СУМКИ / РЮКЗАКИ', keywords: ['bag', 'сумка', 'рюкзак', 'backpack', 'tote', 'тоут', 'мессенджер'] },
  { id: 'jeans', tag: '#JEANS', label: 'ДЖИНСЫ / БРЮКИ', keywords: ['jeans', 'джинсы', 'pants', 'брюки', 'trousers', 'штаны', 'denim', 'деним', 'cargo', 'карго'] },
  { id: 'sweater', tag: '#SWEATER', label: 'СВИТЕРЫ / ДЖЕМПЕРЫ', keywords: ['sweater', 'свитер', 'knit', 'джемпер', 'cardigan', 'кардиган', 'вязаный', 'кофта'] },
  { id: 'zip', tag: '#ZIP', label: 'ЗИПКИ / ZIP-HOODIE', keywords: ['zip', 'зип', 'зипка', 'зип-худи'] },
  { id: 'long', tag: '#LONG', label: 'ЛОНГСЛИВЫ', keywords: ['longsleeve', 'лонгслив', 'sandlong', 'long', 'лонг'] },
  { id: 'tee', tag: '#TEE', label: 'ФУТБОЛКИ / МАЙКИ', keywords: ['tee', 'футболка', 'майка', 't-shirt'] },
  { id: 'shoes', tag: '#SHOES', label: 'ОБУВЬ / БОТИНКИ', keywords: ['shoes', 'обувь', 'sneakers', 'кроссовки', 'boots', 'ботинки', 'geobasket', 'high-top', 'кеды', 'лоферы', 'боты'] },
  { id: 'hoodie', tag: '#HOODIE', label: 'ХУДИ / ТОЛСТОВКИ', keywords: ['hoodie', 'худи', 'толстовка'] },
  { id: 'shorts', tag: '#SHORTS', label: 'ШОРТЫ', keywords: ['shorts', 'шорты', 'бермуды'] },
  { id: 'shirt', tag: '#SHIRT', label: 'РУБАШКИ', keywords: ['shirt', 'рубашка', 'сорочка'] },
  { id: 'vest', tag: '#VEST', label: 'ЖИЛЕТЫ', keywords: ['vest', 'жилет', 'жилетка'] },
  { id: 'necklace', tag: '#NECKLACE', label: 'ЦЕПИ / КОЛЬЕ', keywords: ['necklace', 'колье', 'цепь', 'подвеска', 'цепочка', 'кулон', 'choker', 'чокер', 'chain'] },
  { id: 'glasses', tag: '#GLASSES', label: 'ОЧКИ', keywords: ['glasses', 'очки', 'sunglasses'] },
  { id: 'mantle', tag: '#MANTLE', label: 'МАНТИИ / НАКИДКИ', keywords: ['mantle', 'мантия', 'cape', 'кейп', 'накидка', 'пончо', 'cloak'] },
  { id: 'accessory', tag: '#ACCESSORY', label: 'АКСЕССУАРЫ', keywords: ['accessory', 'аксессуар', 'аксессуары', 'belt', 'ремень', 'ring', 'кольцо', 'wallet', 'кошелек', 'cap', 'кепка', 'beanie', 'шапка', 'перчатки', 'gloves', 'браслет'] },
];

export interface RandomBoxItem {
  id: string;
  tag: string;
  name: string;
  count: string;
  label: string;
  price: string;
}

export const RANDOM_BOXES: RandomBoxItem[] = [
  { id: 'mini', tag: '#MINI', name: 'MINI', count: '2-3', label: 'itemz', price: '2 000 ₽' },
  { id: 'classic', tag: '#CLASSIC', name: 'CLASSIC', count: '5-7', label: 'itemz', price: '5 000 ₽' },
  { id: 'hard', tag: '#HARD', name: 'HARD', count: '8-10', label: 'itemz', price: '8 000 ₽' },
  { id: 'xtra', tag: '#XTRA', name: 'XTRA', count: '15', label: 'itemz', price: '14 000 ₽' },
];

// Форматирование цены: убираем случайные точки на конце и лишние знаки препинания
export function cleanPrice(price: string): string {
  if (!price) return 'ЦЕНА ПО ЗАПРОСУ';
  // Убираем точки на конце или внутри между цифрами и валютой
  let cleaned = price.trim();
  // Если заканчивается на точку (например "4 100 ₽." или "4100.")
  cleaned = cleaned.replace(/\.+$/, '');
  // Если точка перед знаком рубля или валюты (например "4100. ₽" или "4100.₽")
  cleaned = cleaned.replace(/\.\s*(₽|руб|rub|usd|\$|€)/gi, ' $1');
  return cleaned.trim();
}

// Отправка событий статистики (посещения, просмотры вещей, клики купить)
export function trackStat(event: {
  type: 'visit' | 'page_view' | 'product_view' | 'buy_click' | 'social_click';
  productId?: string;
  title?: string;
  target?: 'telegram' | 'pinterest';
}) {
  try {
    let visitorId = localStorage.getItem('inf_visitor_id');
    if (!visitorId) {
      visitorId = 'v_' + Math.random().toString(36).substring(2, 10);
      localStorage.setItem('inf_visitor_id', visitorId);
    }
    fetch('/api/track', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...event, visitorId }),
      keepalive: true,
    }).catch(() => {});
  } catch {
    // Бесшумно игнорируем
  }
}

// Определение категории вещи
export function matchItemCategory(item: ProductItem, categoryId: string): boolean {
  if (categoryId === 'all') return true;

  // Прямое совпадение по полю category
  if (item.category && item.category.toLowerCase() === categoryId.toLowerCase()) {
    return true;
  }

  const catObj = CATEGORIES.find(c => c.id === categoryId);
  if (!catObj) return false;

  const titleLower = item.title.toLowerCase();

  // Совпадение по хэштегу в названии (например #hoodie)
  if (titleLower.includes(catObj.tag.toLowerCase())) {
    return true;
  }

  // Поиск по ключевым словам
  return catObj.keywords.some(kw => {
    const regex = new RegExp(`(^|[\\s_#\\-,./])${kw}([\\s_#\\-,./]|$)`, 'i');
    return regex.test(titleLower);
  });
}

export function getProductCategoryLabel(item: ProductItem): string | null {
  if (item.category && item.category.trim() && item.category.toLowerCase() !== 'all') {
    return item.category.trim().toUpperCase();
  }
  const matched = CATEGORIES.find(cat => cat.id !== 'all' && matchItemCategory(item, cat.id));
  return matched ? matched.id.toUpperCase() : null;
}

// Начальные данные (fallback)
export const INITIAL_PRODUCTS: ProductItem[] = [
  {
    id: "inf-01",
    title: "UNDERCOVER SS03 'SCAB' DISTRESSED HOODIE",
    price: "48 000 ₽",
    category: "hoodie",
    image: "https://images.unsplash.com/photo-1556905055-8f358a7a47b2?auto=format&fit=crop&w=1000&q=80",
    measurements: [
      { label: "Длина по спине", value: "68 см" },
      { label: "Полуобхват груди", value: "58 см" },
      { label: "Длина рукава", value: "65 см" },
      { label: "Ширина плеч", value: "50 см" }
    ]
  },
  {
    id: "inf-02",
    title: "HELMUT LANG 1999 ASTRONAUT BALLISTIC PARKA",
    price: "85 000 ₽",
    category: "jacket",
    image: "https://images.unsplash.com/photo-1544441893-675973e31985?auto=format&fit=crop&w=1000&q=80",
    measurements: [
      { label: "Длина изделия", value: "92 см" },
      { label: "Полуобхват груди", value: "62 см" },
      { label: "Рукав от горловины", value: "80 см" }
    ]
  },
  {
    id: "inf-03",
    title: "RICK OWENS GEOBASKET LEATHER HIGH-TOP",
    price: "64 000 ₽",
    category: "shoes",
    image: "https://images.unsplash.com/photo-1549298916-b41d501d3772?auto=format&fit=crop&w=1000&q=80",
    measurements: [
      { label: "Размер стельки", value: "28.0 см (43 EU)" },
      { label: "Высота голенища", value: "21 см" },
      { label: "Материал", value: "Calfskin Leather 100%" }
    ]
  },
  {
    id: "inf-04",
    title: "RAF SIMONS AW01 'RIOT' OVERSIZED BOMBER",
    price: "195 000 ₽",
    category: "jacket",
    image: "https://images.unsplash.com/photo-1551028719-00167b16eac5?auto=format&fit=crop&w=1000&q=80",
    measurements: [
      { label: "Длина по спине", value: "72 см" },
      { label: "Полуобхват груди", value: "68 см" },
      { label: "Длина рукава", value: "66 см" },
      { label: "Плечи", value: "56 см" }
    ]
  },
  {
    id: "inf-05",
    title: "MAISON MARGIELA ARTISANAL CARGO TROUSERS",
    price: "42 000 ₽",
    category: "jeans",
    image: "https://images.unsplash.com/photo-1624378439575-d8705ad7ae80?auto=format&fit=crop&w=1000&q=80",
    measurements: [
      { label: "Полуобхват талии", value: "42 см" },
      { label: "Длина по внешнему шву", value: "108 см" },
      { label: "Выход штанины", value: "24 см" }
    ]
  },
  {
    id: "inf-06",
    title: "CHROME HEARTS .925 DAGGER STERLING HOODIE",
    price: "74 000 ₽",
    category: "hoodie",
    image: "https://images.unsplash.com/photo-1509967419530-da38b4704bc6?auto=format&fit=crop&w=1000&q=80",
    measurements: [
      { label: "Длина по спине", value: "70 см" },
      { label: "Полуобхват груди", value: "59 см" },
      { label: "Длина рукава", value: "65 см" },
      { label: "Фурнитура", value: "Серебро .925" }
    ]
  },
  {
    id: "inf-07",
    title: "YOHJI YAMAMOTO WOOL GABARDINE BLAZER",
    price: "58 000 ₽",
    category: "jacket",
    image: "https://images.unsplash.com/photo-1507679799987-c73779587ccf?auto=format&fit=crop&w=1000&q=80",
    measurements: [
      { label: "Длина изделия", value: "86 см" },
      { label: "Полуобхват груди", value: "60 см" },
      { label: "Ширина плеч", value: "51 см" },
      { label: "Длина рукава", value: "64 см" }
    ]
  },
  {
    id: "inf-08",
    title: "NUMBER (N)INE AW05 'HIGH STREETS' PANTS",
    price: "36 000 ₽",
    category: "jeans",
    image: "https://images.unsplash.com/photo-1517445312882-bc9910d016b7?auto=format&fit=crop&w=1000&q=80",
    measurements: [
      { label: "Полуобхват талии", value: "41 см" },
      { label: "Длина по внешнему шву", value: "105 см" },
      { label: "Выход штанины", value: "19 см" }
    ]
  }
];

export default function App() {
  const [hasEntered, setHasEntered] = useState<boolean>(false);
  const [isTransitioning, setIsTransitioning] = useState<boolean>(false);
  const [introPhase, setIntroPhase] = useState<'idle' | 'logo' | 'opening'>('idle');

  const [products, setProducts] = useState<ProductItem[]>(INITIAL_PRODUCTS);
  const [selectedProduct, setSelectedProduct] = useState<ProductItem | null>(null);
  const [activeMediaTab, setActiveMediaTab] = useState<'photo' | 'video'>('photo');
  const [activePhotoIndex, setActivePhotoIndex] = useState<number>(0);
  const touchStartXRef = useRef<number | null>(null);
  const [activeCategory, setActiveCategory] = useState<string>('all');
  const [isMenuOpen, setIsMenuOpen] = useState<boolean>(false);
  const [isLoreOpen, setIsLoreOpen] = useState<boolean>(false);
  const [isRandomBoxOpen, setIsRandomBoxOpen] = useState<boolean>(false);
  const [selectedRandomBox, setSelectedRandomBox] = useState<string>('#MINI');
  const [dropCountdown, setDropCountdown] = useState(() => getDropCountdown(PANTS_DROP_TARGET_MS));

  const selectedProductImages = useMemo(() => {
    return selectedProduct ? getProductImages(selectedProduct) : [];
  }, [selectedProduct]);

  const activeBoxObj = useMemo(() => {
    return RANDOM_BOXES.find(b => b.tag === selectedRandomBox) || RANDOM_BOXES[0];
  }, [selectedRandomBox]);

  const handleAccessClick = useCallback(() => {
    if (isTransitioning) return;
    setIsTransitioning(true);

    // Воспроизведение стартового трека при нажатии CLICK TO ACCESS
    playIntroSound();

    // 1. Показываем логотип INFINEGO
    setIntroPhase('logo');

    // 2. Быстро и плавно растворяем (через 700мс)
    setTimeout(() => {
      setIntroPhase('opening');
    }, 700);

    // 3. Полностью демонтируем оверлей из DOM (через 1100мс)
    setTimeout(() => {
      setHasEntered(true);
    }, 1100);
  }, [isTransitioning]);

  // Загрузка товаров с сервера с проверкой на реальные изменения (чтобы не вызывать лишние рендеры)
  const fetchProducts = useCallback(async () => {
    try {
      const res = await fetch('/api/items');
      if (res.ok) {
        const data = await res.json();
        if (data.ok && Array.isArray(data.items) && data.items.length > 0) {
          setProducts((prev) => {
            if (JSON.stringify(prev) === JSON.stringify(data.items)) {
              return prev;
            }
            return data.items;
          });
        }
      }
    } catch {
      // Игнорируем сетевые сбои
    }
  }, []);

  // Первичная загрузка и легкий интервал обновления + трекинг визита
  useEffect(() => {
    fetchProducts();
    
    // Фиксируем визит на сайт
    trackStat({ type: 'visit' });
    trackStat({ type: 'page_view' });

    const interval = setInterval(fetchProducts, 8000);
    return () => clearInterval(interval);
  }, [fetchProducts]);

  // Обновление обратного отсчета до DESTROYED PANTS DROP (20 декабря 20:00 MSK)
  useEffect(() => {
    const timer = setInterval(() => {
      setDropCountdown(getDropCountdown(PANTS_DROP_TARGET_MS));
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  // Закрытие модального окна и меню по Escape + листание фото стрелками
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSelectedProduct(null);
        setIsMenuOpen(false);
        setIsLoreOpen(false);
        setIsRandomBoxOpen(false);
      } else if (selectedProduct && activeMediaTab === 'photo' && selectedProductImages.length > 1) {
        if (e.key === 'ArrowRight') {
          setActivePhotoIndex((prev) => (prev + 1) % selectedProductImages.length);
        } else if (e.key === 'ArrowLeft') {
          setActivePhotoIndex((prev) => (prev - 1 + selectedProductImages.length) % selectedProductImages.length);
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [selectedProduct, activeMediaTab, selectedProductImages.length]);

  // Блокировка скролла при открытой карточке товара, меню, лоре или рандом боксе
  useEffect(() => {
    if (selectedProduct || isMenuOpen || isLoreOpen || isRandomBoxOpen) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = '';
    }
  }, [selectedProduct, isMenuOpen, isLoreOpen, isRandomBoxOpen]);

  const getTelegramBuyUrl = useCallback((itemTitle: string) => {
    const message = `Здравствуйте! Интересует вещь: ${itemTitle}`;
    return `https://t.me/${TELEGRAM_USERNAME}?text=${encodeURIComponent(message)}`;
  }, []);

  // Мемоизация отфильтрованных товаров (устраняет микрофризы каталога)
  const filteredProducts = useMemo(() => {
    return products.filter(item => matchItemCategory(item, activeCategory));
  }, [products, activeCategory]);

  // Мемоизация счетчиков категорий
  const categoryCounts = useMemo(() => {
    const counts: Record<string, number> = { all: products.length };
    for (const cat of CATEGORIES) {
      if (cat.id !== 'all') {
        counts[cat.id] = products.filter(item => matchItemCategory(item, cat.id)).length;
      }
    }
    return counts;
  }, [products]);

  const getCategoryCount = useCallback((catId: string) => {
    return categoryCounts[catId] || 0;
  }, [categoryCounts]);

  // Список категорий для меню: скрываем пустые категории (где 0 товаров)
  const visibleCategories = useMemo(() => {
    return CATEGORIES.filter(cat => {
      if (cat.id === 'all') return true; // #ALL показываем всегда
      return (categoryCounts[cat.id] || 0) > 0;
    });
  }, [categoryCounts]);

  // Если выбранная категория опустела, автоматически сбрасываем на 'all'
  useEffect(() => {
    if (activeCategory !== 'all' && (categoryCounts[activeCategory] || 0) === 0) {
      setActiveCategory('all');
    }
  }, [activeCategory, categoryCounts]);

  const currentCategoryObj = useMemo(() => {
    return CATEGORIES.find(c => c.id === activeCategory);
  }, [activeCategory]);

  return (
    <div className="min-h-screen bg-black text-white selection:bg-white selection:text-black font-mono relative overflow-x-hidden touch-pan-y">
      {/* Фоновая вертикальная полоска сзади всех вещей и надписей */}
      <div
        aria-hidden="true"
        className="fixed inset-0 z-0 pointer-events-none select-none mix-blend-lighten"
        style={{
          backgroundImage: "url('/assets/aistudio/photo_2026-11-28_16-12-20_dbcfb0c3.jpg')",
          backgroundPosition: 'center top',
          backgroundRepeat: 'repeat-y',
          backgroundSize: '92px auto',
        }}
      />
      {/* ================================================================= */}
      {/* ЭКРАН ВХОДА: СТРОГО ГЛУБОКИЙ ЧЕРНЫЙ ФОН КАК НА ВИДЕО (БЕЗ ЛИШНИХ НАДПИСЕЙ) */}
      {/* ================================================================= */}
      {!hasEntered && (
        <div 
          onClick={handleAccessClick}
          className={`fixed inset-0 z-[100] bg-black flex flex-col items-center justify-center cursor-pointer select-none transition-opacity duration-700 ease-out ${
            introPhase === 'opening' ? 'opacity-0 pointer-events-none' : 'opacity-100'
          }`}
          style={{ backgroundColor: '#000000' }}
          role="button"
          aria-label="Click to access"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              handleAccessClick();
            }
          }}
        >
          {/* Фаза 1: Только чистый CLICK TO ACCESS по центру абсолютно черного экрана */}
          {introPhase === 'idle' && (
            <div className="flex items-center justify-center">
              <span className="anim-access-pulse text-white text-base sm:text-lg md:text-xl lg:text-2xl font-bold uppercase font-mono tracking-[0.25em] text-center">
                CLICK TO ACCESS
              </span>
            </div>
          )}

          {/* Фаза 2: Фирменный логотип INFINEGO строго как на 0:03 видео при клике */}
          {(introPhase === 'logo' || introPhase === 'opening') && (
            <div className="w-full max-w-[280px] sm:max-w-[380px] md:max-w-[480px] px-6 flex justify-center anim-logo-reveal">
              <svg 
                viewBox="0 0 560 52" 
                className="w-full h-auto block"
                xmlns="http://www.w3.org/2000/svg"
                role="img"
                aria-label={BRAND_NAME}
              >
                <text
                  x="50%"
                  y="54%"
                  textAnchor="middle"
                  dominantBaseline="middle"
                  fill="#FFFFFF"
                  fontFamily="'InfinegoDisplay', 'Syncopate', 'Unbounded', sans-serif"
                  fontWeight="700"
                  fontSize="30"
                  textLength="540"
                  lengthAdjust="spacingAndGlyphs"
                >
                  {BRAND_NAME}
                </text>
              </svg>
            </div>
          )}
        </div>
      )}

      {/* ================================================================= */}
      {/* ШАПКА САЙТА: СЛЕВА МЕНЮ (ТРИ ПОЛОСКИ), ПО ЦЕНТРУ ЛОГОТИП, СПРАВА PINTEREST + TELEGRAM */}
      {/* ================================================================= */}
      <header className="relative z-10 px-4 py-5 sm:py-7 md:py-8 max-w-[1600px] mx-auto w-full flex items-center justify-between select-none">
        {/* Слева: Кнопка Меню (Три полоски + КАТАЛОГ) */}
        <div className="w-24 sm:w-44 flex items-center justify-start">
          <button
            onClick={() => setIsMenuOpen(true)}
            className="flex items-center gap-2 text-white hover:text-neutral-400 transition-none p-2 -ml-2 cursor-pointer focus:outline-none group"
            aria-label="Открыть меню каталога"
          >
            <div className="flex flex-col justify-center items-start w-5 h-4 gap-1 shrink-0">
              <span className="w-5 h-[1.5px] bg-white block group-hover:bg-neutral-400 transition-none" />
              <span className="w-3.5 h-[1.5px] bg-white block group-hover:bg-neutral-400 transition-none" />
              <span className="w-5 h-[1.5px] bg-white block group-hover:bg-neutral-400 transition-none" />
            </div>
            <span className="text-[10px] sm:text-xs tracking-[0.15em] font-mono uppercase hidden sm:inline-block whitespace-nowrap">
              {activeCategory === 'all' ? 'КАТАЛОГ' : (currentCategoryObj?.tag || 'КАТАЛОГ')}
            </span>
          </button>
        </div>

        {/* По центру: Логотип (Клик открывает окошко с лором; размытый зернистый отступ от полоски) */}
        <div className="relative w-full max-w-[140px] sm:max-w-[190px] md:max-w-[220px] flex justify-center">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -inset-x-10 -inset-y-7 z-0"
            style={{
              background: 'radial-gradient(ellipse 68% 60% at 50% 50%, #000000 34%, rgba(0,0,0,0.88) 58%, rgba(0,0,0,0) 100%)',
              filter: 'blur(10px)',
            }}
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute left-1/2 -translate-x-1/2 -inset-y-9 w-24 z-0"
            style={{
              backgroundImage: `url("data:image/svg+xml,%3Csvg viewBox='0 0 120 120' xmlns='http://www.w3.org/2000/svg'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='3' stitchTiles='stitch'/%3E%3CfeColorMatrix type='matrix' values='0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1.8 -0.45'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E")`,
              backgroundSize: '90px 90px',
              WebkitMaskImage: 'radial-gradient(ellipse at center, transparent 20%, black 58%, transparent 94%)',
              maskImage: 'radial-gradient(ellipse at center, transparent 20%, black 58%, transparent 94%)',
            }}
          />
          <svg 
            viewBox="0 0 560 52" 
            className="relative z-10 w-full h-auto block cursor-pointer transition-opacity duration-150 hover:opacity-75 focus:outline-none"
            xmlns="http://www.w3.org/2000/svg"
            role="button"
            tabIndex={0}
            aria-label={`${BRAND_NAME} — О бутике`}
            onClick={() => setIsLoreOpen(true)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                setIsLoreOpen(true);
              }
            }}
          >
            <text
              x="50%"
              y="54%"
              textAnchor="middle"
              dominantBaseline="middle"
              fill="#FFFFFF"
              fontFamily="'InfinegoDisplay', 'Syncopate', 'Unbounded', sans-serif"
              fontWeight="700"
              fontSize="28"
              textLength="540"
              lengthAdjust="spacingAndGlyphs"
            >
              {BRAND_NAME}
            </text>
          </svg>
        </div>

        {/* Справа: Иконки Pinterest и Telegram (Канал) */}
        <div className="w-24 sm:w-44 flex items-center justify-end gap-1 sm:gap-2">
          <a
            href={PINTEREST_URL}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => trackStat({ type: 'social_click', target: 'pinterest' })}
            className="text-white hover:text-neutral-400 transition-none p-2"
            aria-label="Pinterest"
          >
            <svg viewBox="0 0 24 24" className="w-4 h-4 sm:w-5 sm:h-5 fill-current" xmlns="http://www.w3.org/2000/svg">
              <path d="M12 0C5.373 0 0 5.372 0 12c0 5.084 3.163 9.426 7.627 11.174-.105-.949-.2-2.405.042-3.441.218-.937 1.407-5.965 1.407-5.965s-.359-.719-.359-1.782c0-1.668.967-2.914 2.171-2.914 1.023 0 1.518.769 1.518 1.69 0 1.029-.655 2.568-.994 3.995-.283 1.194.599 2.169 1.777 2.169 2.133 0 3.772-2.249 3.772-5.495 0-2.873-2.064-4.882-5.012-4.882-3.414 0-5.418 2.561-5.418 5.207 0 1.031.397 2.138.893 2.738a.36.36 0 0 1 .083.345l-.333 1.36c-.053.22-.174.267-.402.161-1.499-.698-2.436-2.889-2.436-4.649 0-3.785 2.75-7.262 7.929-7.262 4.163 0 7.398 2.967 7.398 6.931 0 4.136-2.607 7.464-6.227 7.464-1.216 0-2.359-.631-2.75-1.378l-.748 2.853c-.271 1.043-1.002 2.35-1.492 3.146C9.57 23.812 10.763 24 12 24c6.627 0 12-5.373 12-12 0-6.628-5.373-12-12-12z"/>
            </svg>
          </a>

          <a
            href={TELEGRAM_CHANNEL_URL}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => trackStat({ type: 'social_click', target: 'telegram' })}
            className="text-white hover:text-neutral-400 transition-none p-2 -mr-2"
            aria-label="Telegram Channel"
          >
            <svg viewBox="0 0 24 24" className="w-5 h-5 fill-current" xmlns="http://www.w3.org/2000/svg">
              <path d="M12 0C5.373 0 0 5.373 0 12s5.373 12 12 12 12-5.373 12-12S18.627 0 12 0zm5.894 8.221l-1.97 9.28c-.145.658-.537.818-1.084.508l-3-2.21-1.446 1.394c-.16.16-.295.295-.605.295l.213-3.053 5.56-5.023c.242-.213-.054-.333-.373-.121l-6.871 4.326-2.962-.924c-.643-.204-.657-.643.136-.953l11.57-4.458c.538-.196 1.006.128.832.965z"/>
            </svg>
          </a>
        </div>
      </header>

      {/* ================================================================= */}
      {/* ИНДИКАТОР АКТИВНОЙ КАТЕГОРИИ (ЕСЛИ ВЫБРАН ФИЛЬТР) */}
      {/* ================================================================= */}
      {activeCategory !== 'all' && (
        <div className="relative z-10 px-4 sm:px-8 max-w-[1600px] mx-auto w-full mb-6">
          <div className="flex items-center justify-between border-b border-neutral-800 pb-3">
            <div className="flex items-center gap-2 sm:gap-3">
              <span className="text-[10px] sm:text-xs text-neutral-500 uppercase tracking-widest font-mono">ГРУППА:</span>
              <span className="text-xs sm:text-sm font-bold font-mono tracking-wider bg-white text-black px-2.5 py-0.5">
                {currentCategoryObj?.tag} ({filteredProducts.length})
              </span>
              <span className="text-[11px] text-neutral-400 font-mono hidden md:inline-block">
                — {currentCategoryObj?.label}
              </span>
            </div>
            <button
              onClick={() => setActiveCategory('all')}
              className="text-[10px] sm:text-xs font-mono text-neutral-400 hover:text-white uppercase tracking-wider underline cursor-pointer"
            >
              СБРОСИТЬ [✕]
            </button>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* ПЛАШКА: RXNDOM ITEMS BY INFINEGO */}
      {/* ================================================================= */}
      <div className="relative z-10 px-4 md:px-8 max-w-[1600px] mx-auto w-full mb-3 sm:mb-4">
        <button
          onClick={() => {
            setIsRandomBoxOpen(true);
            trackStat({ type: 'page_view' });
          }}
          className="w-full group relative flex items-center justify-center py-3.5 px-4 sm:px-6 bg-black border border-white hover:bg-white hover:text-black transition-colors duration-150 cursor-pointer text-center select-none"
          aria-label="Открыть информацию о RXNDOM ITEMS BY INFINEGO"
        >
          <span className="font-mono font-bold tracking-[0.25em] text-xs sm:text-sm uppercase text-white group-hover:text-black">
            RXNDOM ITEMS BY INFINEGO
          </span>
        </button>
      </div>

      {/* ================================================================= */}
      {/* ПЛАШКА: INFINEGO FIRST PANTS DROP (ОБРАТНЫЙ ОТСЧЕТ) */}
      {/* ================================================================= */}
      <div className="relative z-10 px-4 md:px-8 max-w-[1600px] mx-auto w-full mb-6 sm:mb-8">
        <div
          className="w-full flex flex-col items-center justify-center py-4 sm:py-5 px-4 sm:px-6 bg-black border border-white text-center select-none"
          aria-label="Обратный отсчет до INFINEGO FIRST PANTS DROP"
        >
          <div className="font-mono font-bold tracking-[0.25em] text-xs sm:text-sm uppercase text-white">
            INFINEGO FIRST PANTS DROP
          </div>
          {dropCountdown.isLive ? (
            <div className="mt-2 font-mono font-bold tracking-[0.3em] text-base sm:text-xl uppercase text-white">
              DROP IS LIVE
            </div>
          ) : (
            <div className="mt-2.5 flex items-center justify-center gap-2 sm:gap-4 font-mono text-white">
              <div className="flex flex-col items-center">
                <span className="text-base sm:text-2xl font-bold tracking-[0.12em] inline-block w-[2.4ch] text-center">
                  {dropCountdown.days}
                </span>
                <span className="text-[8px] sm:text-[9px] tracking-[0.2em] text-neutral-400 uppercase mt-0.5">
                  DAYS
                </span>
              </div>
              <span className="text-sm sm:text-xl font-bold text-neutral-500 -mt-3">:</span>
              <div className="flex flex-col items-center">
                <span className="text-base sm:text-2xl font-bold tracking-[0.12em] inline-block w-[2.4ch] text-center">
                  {dropCountdown.hours}
                </span>
                <span className="text-[8px] sm:text-[9px] tracking-[0.2em] text-neutral-400 uppercase mt-0.5">
                  HRS
                </span>
              </div>
              <span className="text-sm sm:text-xl font-bold text-neutral-500 -mt-3">:</span>
              <div className="flex flex-col items-center">
                <span className="text-base sm:text-2xl font-bold tracking-[0.12em] inline-block w-[2.4ch] text-center">
                  {dropCountdown.minutes}
                </span>
                <span className="text-[8px] sm:text-[9px] tracking-[0.2em] text-neutral-400 uppercase mt-0.5">
                  MIN
                </span>
              </div>
              <span className="text-sm sm:text-xl font-bold text-neutral-500 -mt-3">:</span>
              <div className="flex flex-col items-center">
                <span className="text-base sm:text-2xl font-bold tracking-[0.12em] inline-block w-[2.4ch] text-center">
                  {dropCountdown.seconds}
                </span>
                <span className="text-[8px] sm:text-[9px] tracking-[0.2em] text-neutral-400 uppercase mt-0.5">
                  SEC
                </span>
              </div>
            </div>
          )}
          <div className="mt-2 font-mono text-[9px] sm:text-[10px] tracking-[0.22em] text-neutral-500 uppercase">
            20 ДЕКАБРЯ // 20:00
          </div>
        </div>
      </div>

      {/* ================================================================= */}
      {/* СЕТКА КАТАЛОГА (ITEMS GRID) */}
      {/* ================================================================= */}
      <main className="relative z-10 px-4 pb-24 md:px-8 max-w-[1600px] mx-auto overflow-x-hidden touch-pan-y">
        {filteredProducts.length === 0 ? (
          <div className="text-center py-24 border border-dashed border-neutral-900 my-8">
            <div className="text-sm sm:text-base font-mono text-neutral-400 uppercase tracking-widest mb-4">
              В категории {currentCategoryObj?.tag} пока нет вещей
            </div>
            <button
              onClick={() => setActiveCategory('all')}
              className="px-6 py-3 bg-white text-black font-mono font-bold uppercase text-xs tracking-widest hover:bg-neutral-200 cursor-pointer"
            >
              СМОТРЕТЬ ВСЕ ВЕЩИ ({products.length})
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-2 md:grid-cols-3 gap-x-4 gap-y-8 md:gap-x-8 md:gap-y-12">
            {filteredProducts.map((item) => {
              const itemImages = getProductImages(item);
              const coverImage = itemImages[0] || item.image;
              return (
              <article 
                key={item.id} 
                className="group flex flex-col cursor-pointer"
                onClick={() => {
                  setSelectedProduct(item);
                  setActiveMediaTab('photo');
                  setActivePhotoIndex(0);
                  trackStat({ type: 'product_view', productId: item.id, title: item.title });
                }}
              >
                {/* 1. Название вещи строго над фото по левому краю */}
                <div className="text-left text-xs sm:text-sm font-medium tracking-tight uppercase line-clamp-1 mb-2 text-white font-mono">
                  {item.title}
                </div>

                {/* 2. Фотография товара */}
                <div className="relative aspect-[3/4] w-full overflow-hidden bg-neutral-950 border border-neutral-900 group-hover:border-white transition-colors duration-200">
                  <img
                    src={coverImage}
                    alt={item.title}
                    loading="lazy"
                    decoding="async"
                    className="w-full h-full object-cover product-photo select-none"
                    onError={(e) => {
                      const target = e.currentTarget;
                      target.src = "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='400' height='533' viewBox='0 0 400 533'><rect width='100%25' height='100%25' fill='%23111111'/><text x='50%25' y='50%25' fill='%23ffffff' font-family='monospace' font-size='14' text-anchor='middle'>[ NO IMAGE ]</text></svg>";
                    }}
                  />
                  {(itemImages.length > 1 || item.video) && (
                    <div className="absolute top-2 right-2 flex items-center gap-1 z-10">
                      {itemImages.length > 1 && (
                        <div className="bg-black/80 backdrop-blur-sm border border-white/20 text-white text-[9px] font-mono font-bold px-1.5 py-0.5 tracking-widest">
                          1/{itemImages.length}
                        </div>
                      )}
                      {item.video && (
                        <div className="bg-black/80 backdrop-blur-sm border border-white/20 text-white text-[9px] font-mono font-bold px-1.5 py-0.5 tracking-widest">
                          VIDEO
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* 3. Снизу под фотографией: цена товара */}
                <div className="text-left text-xs sm:text-sm font-semibold tracking-wider mt-2.5 text-white font-mono">
                  {cleanPrice(item.price)}
                </div>
              </article>
              );
            })}
          </div>
        )}
      </main>

      {/* ================================================================= */}
      {/* МЕНЮ КАТАЛОГА (ТОЛЬКО БЛЮР И ЛЕГКОЕ ПРИТЕМНЕНИЕ ПОД ТЕКСТОМ) */}
      {/* ================================================================= */}
      {isMenuOpen && (
        <div 
          className="fixed inset-0 z-50 flex items-center justify-start backdrop-blur-2xl bg-black/20 transition-all duration-300 select-none overflow-hidden"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setIsMenuOpen(false);
            }
          }}
          role="dialog"
          aria-modal="true"
        >
          {/* Панель: без глухой черной коробки, мягкий градиент притемнения блюра слева направо */}
          <div className="relative w-full max-w-[340px] sm:max-w-[440px] h-full flex flex-col justify-between p-6 sm:p-10 bg-gradient-to-r from-black/60 via-black/35 to-transparent anim-drawer-in overflow-x-hidden">
            {/* Верх: Заголовок и крестик */}
            <div className="flex items-center justify-between pb-6 border-b border-white/15">
              <div>
                <div className="text-xs font-mono font-bold tracking-[0.3em] uppercase text-white drop-shadow-[0_2px_4px_rgba(0,0,0,0.8)]">
                  // КАТАЛОГ
                </div>
                <div className="text-[10px] font-mono text-neutral-300 uppercase mt-0.5 tracking-wider drop-shadow-[0_1px_2px_rgba(0,0,0,0.8)]">
                  ВЫБОР КАТЕГОРИИ
                </div>
              </div>
              <button
                onClick={() => setIsMenuOpen(false)}
                className="text-neutral-300 hover:text-white font-mono text-sm tracking-widest p-2 cursor-pointer focus:outline-none transition-colors drop-shadow-[0_1px_2px_rgba(0,0,0,0.8)]"
                aria-label="Закрыть меню"
              >
                [✕]
              </button>
            </div>

            {/* КРУГОВОЕ ДВИЖЕНИЕ ПО ДУГЕ: СЛЕВА ➔ НАПРАВО (В ЦЕНТРЕ) ➔ НАЛЕВО */}
            <div className="relative my-auto py-8">
              <div 
                className="cylinder-scroll-container max-h-[62vh] overflow-y-auto overflow-x-hidden touch-pan-y py-28 pr-14 space-y-4 relative z-10 no-scrollbar"
                onScroll={(e) => {
                  const container = e.currentTarget;
                  const centerY = container.scrollTop + container.clientHeight / 2;
                  const items = container.querySelectorAll<HTMLElement>('.cylinder-item');
                  items.forEach((item) => {
                    const itemCenter = item.offsetTop + item.offsetHeight / 2;
                    const diff = (itemCenter - centerY) / (container.clientHeight / 2);
                    const clampedDiff = Math.max(-1.4, Math.min(1.4, diff));
                    
                    // Круговая траектория (дуга окружности):
                    // В центре (clampedDiff == 0): выезжает вправо (+ translateX 40-50px)
                    // Сверху и снизу (clampedDiff != 0): возвращается обратно влево (translateX 0px)
                    const circularArc = Math.cos(clampedDiff * (Math.PI / 2.8)); 
                    const translateX = Math.max(0, circularArc) * 44; // вылет вправо по кругу
                    const rotateY = (1 - circularArc) * -18; // легкий угол круга
                    const rotateZ = clampedDiff * 4; // наклон по касательной круга
                    const scale = 0.85 + circularArc * 0.25; // увеличение в пике круга
                    const opacity = Math.max(0.2, circularArc);

                    item.style.transform = `translate3d(${translateX}px, 0, 0) rotateY(${rotateY}deg) rotateZ(${rotateZ}deg) scale3d(${scale}, ${scale}, 1)`;
                    item.style.opacity = `${opacity}`;
                  });
                }}
                ref={(el) => {
                  if (el) {
                    requestAnimationFrame(() => {
                      const centerY = el.scrollTop + el.clientHeight / 2;
                      const items = el.querySelectorAll<HTMLElement>('.cylinder-item');
                      items.forEach((item) => {
                        const itemCenter = item.offsetTop + item.offsetHeight / 2;
                        const diff = (itemCenter - centerY) / (el.clientHeight / 2);
                        const clampedDiff = Math.max(-1.4, Math.min(1.4, diff));
                        const circularArc = Math.cos(clampedDiff * (Math.PI / 2.8));
                        const translateX = Math.max(0, circularArc) * 44;
                        const rotateY = (1 - circularArc) * -18;
                        const rotateZ = clampedDiff * 4;
                        const scale = 0.85 + circularArc * 0.25;
                        const opacity = Math.max(0.2, circularArc);

                        item.style.transform = `translate3d(${translateX}px, 0, 0) rotateY(${rotateY}deg) rotateZ(${rotateZ}deg) scale3d(${scale}, ${scale}, 1)`;
                        item.style.opacity = `${opacity}`;
                      });
                    });
                  }
                }}
              >
                {visibleCategories.map((cat) => {
                  const count = getCategoryCount(cat.id);
                  const isActive = activeCategory === cat.id;

                  return (
                    <button
                      key={cat.id}
                      onClick={() => {
                        setActiveCategory(cat.id);
                        setIsMenuOpen(false);
                      }}
                      className={`cylinder-item w-full text-left py-2.5 px-2 flex items-center justify-between font-mono tracking-widest uppercase cursor-pointer select-none transition-colors ${
                        isActive
                          ? 'text-white font-black text-base sm:text-lg drop-shadow-[0_2px_8px_rgba(0,0,0,0.9)]'
                          : 'text-neutral-300 hover:text-white text-xs sm:text-sm drop-shadow-[0_1px_3px_rgba(0,0,0,0.8)]'
                      }`}
                    >
                      <div className="flex items-center gap-2">
                        <span className={isActive ? 'underline underline-offset-4' : ''}>{cat.tag}</span>
                        <span className={`text-[10px] font-bold px-1.5 py-0.2 rounded-none ${isActive ? 'bg-white text-black' : 'bg-neutral-800 text-neutral-300'}`}>
                          {count}
                        </span>
                        {cat.id !== 'all' && (
                          <span className={`text-[10px] tracking-normal lowercase hidden sm:inline ml-1 ${isActive ? 'text-neutral-200' : 'text-neutral-400'}`}>
                            {cat.label.split('/')[0].trim()}
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Низ: контакты */}
            <div className="pt-6 border-t border-white/15 space-y-2.5">
              <a
                href={TELEGRAM_CHANNEL_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center justify-between text-xs font-mono text-neutral-300 hover:text-white py-1 uppercase tracking-wider transition-colors drop-shadow-[0_1px_2px_rgba(0,0,0,0.8)]"
              >
                <span>TELEGRAM КАНАЛ</span>
                <span>↗</span>
              </a>
              <a
                href={`https://t.me/${TELEGRAM_USERNAME}`}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center justify-between text-xs font-mono text-neutral-300 hover:text-white py-1 uppercase tracking-wider transition-colors drop-shadow-[0_1px_2px_rgba(0,0,0,0.8)]"
              >
                <span>МЕНЕДЖЕР В ЛС</span>
                <span>@{TELEGRAM_USERNAME}</span>
              </a>
            </div>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* МОДАЛЬНОЕ ОКНО ТОВАРА */}
      {/* ================================================================= */}
      {selectedProduct && (
        <div 
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/95 p-3 sm:p-6 overflow-y-auto"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setSelectedProduct(null);
            }
          }}
          role="dialog"
          aria-modal="true"
        >
          <div className="relative w-full max-w-3xl bg-black border border-white p-4 sm:p-8 max-h-[92vh] overflow-y-auto text-white">
            <button
              onClick={() => setSelectedProduct(null)}
              className="absolute top-3 right-3 sm:top-5 sm:right-5 text-xl sm:text-2xl font-mono text-white hover:text-neutral-400 p-2 leading-none focus:outline-none cursor-pointer"
              aria-label="Закрыть"
            >
              ✕
            </button>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6 sm:gap-8 items-start pt-6 sm:pt-2">
              <div className="flex flex-col gap-3">
                {/* Медиа-контейнер (фото или видео) */}
                <div
                  className="relative aspect-[3/4] w-full overflow-hidden bg-neutral-950 border border-neutral-800 group/media"
                  onTouchStart={(e) => {
                    if (activeMediaTab === 'photo' && selectedProductImages.length > 1) {
                      touchStartXRef.current = e.touches[0].clientX;
                    }
                  }}
                  onTouchEnd={(e) => {
                    if (activeMediaTab === 'photo' && selectedProductImages.length > 1 && touchStartXRef.current !== null) {
                      const diffX = e.changedTouches[0].clientX - touchStartXRef.current;
                      if (Math.abs(diffX) > 35) {
                        if (diffX < 0) {
                          setActivePhotoIndex((prev) => (prev + 1) % selectedProductImages.length);
                        } else {
                          setActivePhotoIndex((prev) => (prev - 1 + selectedProductImages.length) % selectedProductImages.length);
                        }
                      }
                    }
                    touchStartXRef.current = null;
                  }}
                >
                  {activeMediaTab === 'video' && safeMediaUrl(selectedProduct.video) ? (
                    <video
                      src={safeMediaUrl(selectedProduct.video)}
                      controls
                      autoPlay
                      loop
                      playsInline
                      className="w-full h-full object-cover bg-black"
                    />
                  ) : (
                    <>
                      <img
                        src={selectedProductImages[activePhotoIndex] || safeMediaUrl(selectedProduct.image)}
                        alt={`${selectedProduct.title} — фото ${activePhotoIndex + 1}`}
                        decoding="async"
                        className="w-full h-full object-cover select-none"
                      />
                      {selectedProductImages.length > 1 && (
                        <>
                          <div className="absolute top-2.5 left-2.5 bg-black/80 backdrop-blur-sm border border-white/20 text-white text-[10px] font-mono font-bold px-2 py-0.5 tracking-widest z-10 select-none">
                            {String(activePhotoIndex + 1).padStart(2, '0')} / {String(selectedProductImages.length).padStart(2, '0')}
                          </div>
                          <button
                            type="button"
                            onClick={() => setActivePhotoIndex((prev) => (prev - 1 + selectedProductImages.length) % selectedProductImages.length)}
                            className="absolute left-2 top-1/2 -translate-y-1/2 w-8 h-10 bg-black/75 hover:bg-white text-white hover:text-black border border-white/25 flex items-center justify-center font-mono text-lg cursor-pointer transition-colors z-10"
                            aria-label="Предыдущее фото"
                          >
                            ‹
                          </button>
                          <button
                            type="button"
                            onClick={() => setActivePhotoIndex((prev) => (prev + 1) % selectedProductImages.length)}
                            className="absolute right-2 top-1/2 -translate-y-1/2 w-8 h-10 bg-black/75 hover:bg-white text-white hover:text-black border border-white/25 flex items-center justify-center font-mono text-lg cursor-pointer transition-colors z-10"
                            aria-label="Следующее фото"
                          >
                            ›
                          </button>
                        </>
                      )}
                    </>
                  )}
                </div>

                {/* Миниатюры фотографий (если фото больше 1) */}
                {activeMediaTab === 'photo' && selectedProductImages.length > 1 && (
                  <div className="grid grid-cols-5 gap-1.5">
                    {selectedProductImages.map((imgUrl, idx) => (
                      <button
                        key={`${imgUrl}-${idx}`}
                        type="button"
                        onClick={() => setActivePhotoIndex(idx)}
                        className={`relative aspect-[3/4] overflow-hidden bg-neutral-950 border cursor-pointer transition-opacity ${
                          idx === activePhotoIndex
                            ? 'border-white opacity-100'
                            : 'border-neutral-800 opacity-50 hover:opacity-85'
                        }`}
                        aria-label={`Фото ${idx + 1}`}
                      >
                        <img
                          src={imgUrl}
                          alt={`${selectedProduct.title} ${idx + 1}`}
                          loading="lazy"
                          className="w-full h-full object-cover select-none"
                        />
                      </button>
                    ))}
                  </div>
                )}

                {/* Переключатель PICS / VIDEO (если у товара добавлено видео) */}
                {selectedProduct.video && (
                  <div className="grid grid-cols-2 gap-2 font-mono text-xs">
                    <button
                      type="button"
                      onClick={() => setActiveMediaTab('photo')}
                      className={`py-2 px-3 uppercase tracking-wider text-center border cursor-pointer transition-none ${
                        activeMediaTab === 'photo'
                          ? 'bg-white text-black font-bold border-white'
                          : 'bg-neutral-950 text-neutral-400 border-neutral-800 hover:text-white hover:border-neutral-600'
                      }`}
                    >
                      {`PICS${selectedProductImages.length > 1 ? ` (${selectedProductImages.length})` : ''}`}
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveMediaTab('video')}
                      className={`py-2 px-3 uppercase tracking-wider text-center border cursor-pointer transition-none ${
                        activeMediaTab === 'video'
                          ? 'bg-white text-black font-bold border-white'
                          : 'bg-neutral-950 text-neutral-400 border-neutral-800 hover:text-white hover:border-neutral-600'
                      }`}
                    >
                      VIDEO
                    </button>
                  </div>
                )}
              </div>

              <div className="flex flex-col h-full justify-between space-y-6">
                <div>
                  <h2 className="text-base sm:text-lg font-bold uppercase tracking-tight font-mono text-white mb-2 leading-snug">
                    {selectedProduct.title}
                  </h2>
                  <div className="text-lg sm:text-xl font-bold font-mono text-white mb-6">
                    {cleanPrice(selectedProduct.price)}
                  </div>

                  {/* Характеристики и замеры в стиле каталога */}
                  {selectedProduct.measurements && selectedProduct.measurements.length > 0 && (
                    <div className="space-y-1.5 font-mono text-xs sm:text-sm mb-6">
                      {selectedProduct.measurements.map((m, idx) => (
                        <div key={idx} className="flex justify-between items-center py-1 border-b border-neutral-900 last:border-none">
                          <span className="text-neutral-400 uppercase tracking-wider">{m.label}</span>
                          <span className="font-semibold text-white tracking-wide">{m.value}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div>
                  {(() => {
                    const categoryLabel = getProductCategoryLabel(selectedProduct);
                    return (
                      <a
                        href={getTelegramBuyUrl(selectedProduct.title)}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={() => {
                          trackStat({
                            type: 'buy_click',
                            productId: selectedProduct.id,
                            title: selectedProduct.title
                          });
                        }}
                        className="block w-full py-4 px-4 sm:px-6 bg-white text-black font-mono font-bold uppercase text-xs sm:text-sm text-center tracking-[0.2em] hover:bg-black hover:text-white border border-white transition-colors duration-150 cursor-pointer"
                      >
                        {categoryLabel ? `BUY ${categoryLabel}` : 'BUY'}
                      </a>
                    );
                  })()}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* ОКОШКО С ЛОРОМ (МАКСИМАЛЬНЫЙ МИНИМАЛИЗМ: ЧИСТЫЙ ТЕКСТ И КРЕСТИК) */}
      {/* ================================================================= */}
      {isLoreOpen && (
        <div 
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/95 p-6 backdrop-blur-none"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setIsLoreOpen(false);
            }
          }}
          role="dialog"
          aria-modal="true"
        >
          <div className="relative w-full max-w-md bg-black text-white p-6 sm:p-8 animate-in fade-in duration-100 select-none">
            {/* Минималистичный крестик в углу */}
            <button
              onClick={() => setIsLoreOpen(false)}
              className="absolute -top-2 -right-2 sm:top-2 sm:right-2 text-neutral-500 hover:text-white font-mono text-sm tracking-widest p-3 cursor-pointer focus:outline-none transition-none"
              aria-label="Закрыть"
            >
              [✕]
            </button>

            {/* Чисто текст, без лишних блоков и рамок */}
            <div className="font-mono text-xs sm:text-sm tracking-wide leading-relaxed space-y-4 text-neutral-300">
              <p>
                INFINEGO — онлайн бутик артизанальной одежды, каждая вещь представлена в единственном экземпляре.
              </p>
              <p className="text-neutral-500">
                все когда либо опубликованные вещи дублируются в Pinterest
              </p>
            </div>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* ПАНЕЛЬ RXNDOM ITEMS (ПО ЦЕНТРУ ЭКРАНА В СТИЛЕ КАТАЛОГА) */}
      {/* ================================================================= */}
      {isRandomBoxOpen && (
        <div 
          className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6 backdrop-blur-2xl bg-black/70 transition-all duration-300 select-none overflow-y-auto"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setIsRandomBoxOpen(false);
            }
          }}
          role="dialog"
          aria-modal="true"
        >
          {/* Центрированная плашка в стиле каталога (без внешней рамки) */}
          <div className="relative w-full max-w-[420px] sm:max-w-[480px] my-auto flex flex-col justify-between p-6 sm:p-8 bg-black/95 shadow-2xl animate-in fade-in zoom-in-95 duration-150">
            {/* Верх: Заголовок и крестик в стиле каталога */}
            <div className="flex items-center justify-between pb-5 border-b border-white/15">
              <div>
                <div className="text-xs font-mono font-bold tracking-[0.3em] uppercase text-white drop-shadow-[0_2px_4px_rgba(0,0,0,0.8)]">
                  // RXNDOM ITEMS
                </div>
                <div className="text-[10px] font-mono text-neutral-300 uppercase mt-0.5 tracking-wider drop-shadow-[0_1px_2px_rgba(0,0,0,0.8)]">
                  ТЫ НИКОГДА НЕ УГАДАЕШЬ
                </div>
              </div>
              <button
                onClick={() => setIsRandomBoxOpen(false)}
                className="text-neutral-300 hover:text-white font-mono text-sm tracking-widest p-2 cursor-pointer focus:outline-none transition-colors drop-shadow-[0_1px_2px_rgba(0,0,0,0.8)]"
                aria-label="Закрыть"
              >
                [✕]
              </button>
            </div>

            {/* Описание концепции и список боксов */}
            <div className="py-5 space-y-5">
              <div className="font-mono text-xs text-neutral-300 leading-relaxed space-y-2 drop-shadow-[0_1px_2px_rgba(0,0,0,0.8)]">
                <p>
                  Приобретая один из <b className="text-white">RXNDOM ITEMS</b>, вы получите определенное количество вещей, подобранных отталкиваясь от предпочтений и размеров заказчика.
                </p>
                <p className="text-neutral-400 text-[11px]">
                  В боксы кладутся вещи из наличия, а также эксклюзивные анрелиз позиции.
                </p>
              </div>

              {/* Список боксов с интерактивным выбором как в каталоге */}
              <div className="space-y-2 font-mono">
                {RANDOM_BOXES.map((box) => {
                  const isSelected = selectedRandomBox === box.tag;
                  return (
                    <button 
                      key={box.tag}
                      type="button"
                      onClick={() => setSelectedRandomBox(box.tag)}
                      className={`w-full text-left py-2.5 px-2 flex items-center justify-between font-mono tracking-widest uppercase cursor-pointer select-none transition-all duration-150 border-b border-neutral-900 last:border-none ${
                        isSelected 
                          ? 'bg-white/10 text-white' 
                          : 'text-neutral-400 hover:text-white hover:bg-neutral-950/60'
                      }`}
                      aria-pressed={isSelected}
                    >
                      <div className="flex items-center gap-2">
                        <span className={`font-bold text-sm sm:text-base transition-colors ${
                          isSelected 
                            ? 'underline underline-offset-4 text-white font-black drop-shadow-[0_2px_8px_rgba(0,0,0,0.9)]' 
                            : 'text-neutral-300'
                        }`}>
                          {box.tag}
                        </span>
                        <span className={`text-[10px] font-bold px-1.5 py-0.2 rounded-none transition-colors ${
                          isSelected ? 'bg-white text-black font-extrabold' : 'bg-neutral-800 text-neutral-300'
                        }`}>
                          {box.count}
                        </span>
                        <span className={`text-[10px] tracking-normal lowercase ml-1 ${
                          isSelected ? 'text-neutral-200' : 'text-neutral-500'
                        }`}>
                          {box.label}
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className={`text-xs sm:text-sm font-bold tracking-wider font-mono ${
                          isSelected ? 'text-white font-extrabold' : 'text-neutral-300'
                        }`}>
                          {box.price}
                        </span>
                        {isSelected && (
                          <span className="text-[10px] text-white font-bold ml-0.5">●</span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Низ: Кнопка BUY и ссылки на контакты в стиле каталога */}
            <div className="pt-5 border-t border-white/15 space-y-4">
              <a
                href={`https://t.me/${TELEGRAM_USERNAME}?text=${encodeURIComponent(`Здравствуйте! Хочу заказать RXNDOM ITEM: ${activeBoxObj.tag} (${activeBoxObj.price}, ${activeBoxObj.count} itemz)`)}`}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => {
                  trackStat({
                    type: 'buy_click',
                    productId: `random-box-${activeBoxObj.id}`,
                    title: `RXNDOM ITEM ${activeBoxObj.tag}`
                  });
                }}
                className="block w-full py-3.5 px-6 bg-white text-black font-mono font-bold uppercase text-xs sm:text-sm text-center tracking-[0.25em] hover:bg-black hover:text-white border border-white transition-colors duration-150 cursor-pointer"
              >
                BUY {activeBoxObj.tag} — {activeBoxObj.price}
              </a>

              <div className="space-y-2">
                <a
                  href={TELEGRAM_CHANNEL_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center justify-between text-xs font-mono text-neutral-300 hover:text-white py-1 uppercase tracking-wider transition-colors drop-shadow-[0_1px_2px_rgba(0,0,0,0.8)]"
                >
                  <span>TELEGRAM КАНАЛ</span>
                  <span>↗</span>
                </a>
                <a
                  href={`https://t.me/${TELEGRAM_USERNAME}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center justify-between text-xs font-mono text-neutral-300 hover:text-white py-1 uppercase tracking-wider transition-colors drop-shadow-[0_1px_2px_rgba(0,0,0,0.8)]"
                >
                  <span>МЕНЕДЖЕР В ЛС</span>
                  <span>@{TELEGRAM_USERNAME}</span>
                </a>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
