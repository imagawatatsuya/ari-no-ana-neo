import { ProtectedView } from './components/ProtectedView';
import { flushSync } from 'react-dom';
import { announceChange, invalidateViews, observeVisibility } from './lib/cache/visibility';
import { rememberOperation, forgetOperation } from './components/OperationHistory';
import { adminIndex } from './services/adminArticles';
import React, { Suspense, lazy, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { DelayedNotice } from './components/DelayedNotice';
import { usePageFocus } from './components/usePageFocus';
import { Novel, ViewMode, Comment, NovelListState, SubmitResult, ReaderIndentMode } from './types';
import { SEED_NOVELS, SEED_COMMENTS } from './seedData';
import { NovelList } from './components/NovelList';
import { RyuseigaiList } from './components/RyuseigaiList';
import { IndentModeControl } from './components/IndentModeControl';
import { publicReader, supabase, verifiedAdminToken } from './services/supabaseClient';
import { deleteNovelAndComments, editNovelInList, toggleHiddenNovelId } from './adminOps';
import { loadReaderIndentMode, saveReaderIndentMode } from './services/readerPreferences';
import { insertNovelWithAuthorIndentFallback } from './services/supabaseCompatibility';
import { annotationSummary, FootnoteMode } from './components/FootnoteRenderer';
import { BASE_PATH, getLegacyHashPath, navigate, parseRoute as parseAppRoute } from './router';
import { finishHomePreview, useNovelList } from './features/novels/useNovelList';
import { novelsToSummaries } from './features/novels/novelSummaries';
import { clearNovelReadCache, evictNovelReadCache } from './lib/cache/novelReadCache';
import { clearNovelListCache } from './lib/cache/novelListCache';
import { scopedStorageKey } from './lib/storageKey';
import {
  loadNovelForRead,
  loadHiddenNovel,
  NOVELS_PER_PAGE,
  RYUSEIGAI_LIST_LIMIT,
} from './services/supabase/novelQueries';

const loadAdminDashboard = () => import('./components/AdminDashboard');
const AdminDrafts = lazy(() => import('./components/AdminDrafts').then(m => ({ default: m.AdminDrafts })));
function browserValue(kind: 'localStorage' | 'sessionStorage', key: string) {
  try { return window[kind].getItem(key); } catch { return null; }
}

const loadPostForm = () => import('./components/PostForm');
const loadNovelReader = () => import('./components/NovelReader');
const loadRyuseigaiReader = () => import('./components/RyuseigaiReader');

const AdminDashboard = lazy(() =>
  loadAdminDashboard().then((module) => ({
    default: module.AdminDashboard,
  })),
);
const PostForm = lazy(() =>
  loadPostForm().then((module) => ({
    default: module.PostForm,
  })),
);
const NovelReader = lazy(() =>
  loadNovelReader().then((module) => ({
    default: module.NovelReader,
  })),
);
const RyuseigaiReader = lazy(() =>
  loadRyuseigaiReader().then((module) => ({
    default: module.RyuseigaiReader,
  })),
);

const ViewFallback: React.FC = () => (
  <div data-route-pending=""><DelayedNotice><div className="list-status-message" role="status">読み込み中……</div></DelayedNotice></div>
);

const getJSTISOString = () => {
  const jstDate = new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Tokyo' }));
  const year = jstDate.getFullYear();
  const month = String(jstDate.getMonth() + 1).padStart(2, '0');
  const day = String(jstDate.getDate()).padStart(2, '0');
  const hours = String(jstDate.getHours()).padStart(2, '0');
  const minutes = String(jstDate.getMinutes()).padStart(2, '0');
  const seconds = String(jstDate.getSeconds()).padStart(2, '0');
  return `${year}-${month}-${day}T${hours}:${minutes}:${seconds}+09:00`;
};

const HIDDEN_IDS_STORAGE_KEY = scopedStorageKey('bunsho_hidden_novel_ids_v1');
const ADMIN_AUTH_STORAGE_KEY = scopedStorageKey('bunsho_admin_auth_v1');
const ADMIN_AUTH_TTL_MS = 1000 * 60 * 30;
const localAdminPassword = import.meta.env.VITE_ADMIN_PASSWORD?.trim() || '';
const localSeedNovels: Novel[] = import.meta.env.DEV && import.meta.env.MODE === 'ryuseigai-dev'
  ? [...SEED_NOVELS, {
    id: 'ryuseigai-dev-sample',
    title: '流星垓の開発用サンプル',
    author: 'テスト作者',
    body: 'これは流星垓での直リンク閲覧を確認するためのサンプル本文です。',
    date: '2026-01-01T00:00:00Z',
    viewCount: 0,
    commentCount: 0,
    voteCount: 0,
    voteSum: 0,
    isRyuseigai: true,
  }]
  : SEED_NOVELS;

function preloadReaders() {
  void loadNovelReader();
  void loadRyuseigaiReader();
}

const App: React.FC = () => {
  const isSupabaseMode = !!supabase;
  const [novels, setNovels] = useState<Novel[]>([]);
  const [comments, setComments] = useState<Comment[]>([]);
  const [hiddenNovelIds, setHiddenNovelIds] = useState<string[]>([]);
  const [initialRoute] = useState(() => isSupabaseMode
    ? parseAppRoute(getLegacyHashPath(location.hash,BASE_PATH) || browserValue('sessionStorage','__spa_path') || location.pathname,BASE_PATH)
    : null);
  const [view, setView] = useState<ViewMode>(initialRoute?.view ?? 'list');
  const [activeNovelId, setActiveNovelId] = useState<string | null>(initialRoute?.activeNovelId ?? null);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [showHelp, setShowHelp] = useState(false);
  const [adminEmailInput, setAdminEmailInput] = useState('');
  const [adminPassInput, setAdminPassInput] = useState('');
  const [isAdminAuthenticated, setIsAdminAuthenticated] = useState(false);
  const [adminShortcut, setAdminShortcut] = useState(false);
  const [authRevision, setAuthRevision] = useState(0);
  const [adminRetry, setAdminRetry] = useState(0);
  const sessionToken = useRef<string>();
  const authGeneration = useRef(0);
  const [readerIdentity, setReaderIdentity] = useState(0);
  const [missing, setMissing] = useState<{id:string; request:number}>();
  const [hiddenAccess, setHiddenAccess] = useState<{owner:string; request:number}>();
  const [showAdminDrafts, setShowAdminDrafts] = useState(false);
  const [articleRequest,setArticleRequest]=useState<{owner:string;id:string}>();
  const [draftRequest,setDraftRequest]=useState<{id:string;query:string;cache:import('./lib/managedKeys').NamedEntry[];owner:string;filter:'all'|'drafts'}>();
  const draftLeaveGuard = useRef<(() => Promise<boolean>) | null>(null);
  const leaveDrafts = async (next: () => void) => {
    if (!draftLeaveGuard.current || await draftLeaveGuard.current()) next();
  };
  useEffect(() => {
    if (window.history.state?.ariIndex == null) window.history.replaceState({ ...window.history.state, ariIndex: 0 }, '');
    let index = window.history.state.ariIndex as number;
    let restoring: number | null = null;
    let generation = 0;
    let approved: number | null = null;
    const protect = (event: PopStateEvent) => {
      if (!event.isTrusted) {
        generation++;
        restoring = approved = null;
        index = window.history.state?.ariIndex ?? index;
        return;
      }
      const destination = event.state?.ariIndex;
      if (typeof destination !== 'number') return;
      if (restoring !== null) {
        event.stopImmediatePropagation();
        if (destination !== index) { window.history.go(index - destination); return; }
        // Wait for the browser to restore the original entry before replaying navigation.
        const target = restoring;
        restoring = null;
        const ticket = ++generation;
        void leaveDrafts(() => {
          if (ticket !== generation || window.history.state?.ariIndex !== index) return;
          approved = target;
          window.history.go(target - index);
        });
        return;
      }
      if (approved === destination) { approved = null; index = destination; return; }
      if (!draftLeaveGuard.current || destination === index) { index = destination; return; }
      const delta = destination - index;
      event.stopImmediatePropagation();
      generation++;
      approved = null;
      restoring = destination;
      window.history.go(-delta);
    };
    window.addEventListener('popstate', protect, true);
    return () => { generation++; window.removeEventListener('popstate', protect, true); };
  }, []);
  const [authUserId, setAuthUserId] = useState<string | null>(null);
  useEffect(()=>{setArticleRequest(undefined);setDraftRequest(undefined);},[authUserId,view]);
  useEffect(() => { setShowAdminDrafts(view==='admin' && location.search==='?draft=new'); }, [authUserId, view]);
  const [readRefresh, setReadRefresh] = useState(0);
  const [currentPage, setCurrentPage] = useState(initialRoute?.page ?? 1);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [readNovel, setReadNovel] = useState<Novel | null>(null);
  const [readComments, setReadComments] = useState<Comment[]>([]);
  const [adminNovels, setAdminNovels] = useState<Novel[]>([]);
  const [adminComments, setAdminComments] = useState<Comment[]>([]);
  const [adminComplete, setAdminComplete] = useState(false);
  const adminFetchGeneration = useRef(0);
  const [readerIndentMode, setReaderIndentMode] = useState<ReaderIndentMode>(() => loadReaderIndentMode());
  const [isLocalDataLoaded, setIsLocalDataLoaded] = useState(isSupabaseMode);
  const readRequestIdRef = useRef(0);
  const [revision, setRevision] = useState(() => { if (isSupabaseMode) clearNovelListCache(); return 0; });
  const [suspended, setSuspended] = useState(false);
  const resumePosition = useRef<{ id: string; y: number }>();
  const [checking, setChecking] = useState(false);
  const [networkFailure, setNetworkFailure] = useState(false);
  const [adminPending, setAdminPending] = useState(false);
  const validation = useRef(0);
  // Keep unsent feedback in memory through a failed revalidation only for this reader and work.
  const pendingComment = useMemo(() => ({ current: null }), [activeNovelId, readerIdentity, view]);
  const readNovelRef = useRef<Novel | null>(null);
  const activeOwner = useRef<string | null>(null);
  const [readCommentsLoadFailed, setReadCommentsLoadFailed] = useState(false);

  const { listState: supabaseListState, totalCount: supabaseTotalCount, refresh: refreshList } = useNovelList(
    isSupabaseMode && view === 'list',
    useMemo(
      () => ({ page: currentPage, search: searchQuery, isRyuseigai: false, pageSize: NOVELS_PER_PAGE }),
      [currentPage, searchQuery],
    ),
    revision,
  );

  useLayoutEffect(() => {
    if (!document.documentElement.hasAttribute('data-fast-home')) return;
    // Reveal the full UI as soon as React mounts, unless doing so would hide
    // usable work links that arrived early. The pending fetch is still shared.
    const earlyLinks = document.querySelector('#fast-home-list a');
    if (!earlyLinks || view !== 'list' || currentPage !== 1 || searchQuery || supabaseListState.status !== 'loading') {
      finishHomePreview();
    }
  }, [view, currentPage, searchQuery, supabaseListState]);

  const { listState: supabaseRyuseigaiListState } = useNovelList(
    isSupabaseMode && view === 'ryuseigai',
    useMemo(
      () => ({ page: 1, search: '', isRyuseigai: true, pageSize: RYUSEIGAI_LIST_LIMIT }),
      [],
    ),
    revision,
  );

  readNovelRef.current = readNovel;

  // 脚注表示モード（管理者設定）
  const FOOTNOTE_MODE_KEY = scopedStorageKey('bunsho_footnote_mode');
  const [footnoteMode, setFootnoteMode] = useState<FootnoteMode>(
    () => (browserValue('localStorage', FOOTNOTE_MODE_KEY) as FootnoteMode) || 'scroll'
  );
  const [listNotice, setListNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!listNotice) return;
    if (view !== 'list') {
      setListNotice(null);
      return;
    }
    const timer = window.setTimeout(() => setListNotice(null), 6000);
    return () => window.clearTimeout(timer);
  }, [listNotice, view]);

  useEffect(() => {
    if (!isSupabaseMode) {
      try { loadFromLocalStorage(); }
      catch { setErrorMsg('端末の保存データを読み込めません。既存データは変更していません。'); return; }
      setIsLocalDataLoaded(true);
    }

    if (isSupabaseMode) { try { localStorage.removeItem(HIDDEN_IDS_STORAGE_KEY); } catch { /* storage disabled */ } }
    const savedHiddenNovelIds = isSupabaseMode ? null : browserValue('localStorage', HIDDEN_IDS_STORAGE_KEY);
    if (savedHiddenNovelIds) {
      try {
        setHiddenNovelIds(JSON.parse(savedHiddenNovelIds));
      } catch {
        setHiddenNovelIds([]);
      }
    }

    if (isSupabaseMode && supabase) {
      // INITIAL_SESSION and subsequent changes use one ordered source.
      const { data: authListener } = supabase.auth.onAuthStateChange((event, session) => {
        const next = session?.user.id ?? null;
        // Supabase can repeat SIGNED_IN for the same session on tab focus.
        if (activeOwner.current === next && sessionToken.current === session?.access_token &&
            (event === 'INITIAL_SESSION' || event === 'SIGNED_IN')) return;
        sessionToken.current = session?.access_token;
        authGeneration.current++;
        validation.current++;
        setAuthRevision(v => v + 1);
        setAdminPending(!!next);
        setAdminShortcut(false);
        setHiddenAccess(undefined);
        setReadNovel(previous => previous?.isHidden ? null : previous);
        if (activeOwner.current === next) return;
        // A late initial session must not remount an already usable public form.
        if (activeOwner.current || event === 'SIGNED_IN') setReaderIdentity(v => v + 1);
        activeOwner.current = next;
        adminFetchGeneration.current++;
        setAdminComplete(false); setIsAdminAuthenticated(false);
        setAdminNovels([]); setAdminComments([]); setHiddenNovelIds([]);
        setErrorMsg(null);
        setAdminEmailInput(''); setAdminPassInput('');
        setAuthUserId(next);
      });

      return () => {
        authListener.subscription.unsubscribe();
      };
    }

    const authAt = Number(browserValue('sessionStorage', ADMIN_AUTH_STORAGE_KEY) || 0);
    if (authAt && Date.now() - authAt < ADMIN_AUTH_TTL_MS) {
      setIsAdminAuthenticated(true);
    } else {
      if (authAt) sessionStorage.removeItem(ADMIN_AUTH_STORAGE_KEY);
    }
  }, [isSupabaseMode]);

  const managing = view === 'admin';
  const needsShortcut = view === 'list' || view === 'post';
  useLayoutEffect(() => {
    if (!isSupabaseMode || managing) return;
    // A shortcut is only a navigation hint. Re-entry always needs fresh authority.
    adminFetchGeneration.current++;
    setIsAdminAuthenticated(false);
    setAdminComplete(false);
    setAdminNovels([]); setAdminComments([]); setHiddenNovelIds([]);
  }, [isSupabaseMode, managing]);

  useLayoutEffect(() => {
    if (!isSupabaseMode) return;
    const ticket = ++validation.current;
    if (!authUserId || (!managing && (!needsShortcut || adminShortcut))) { setAdminPending(false); return; }
    setAdminPending(true);
    let timer: number | undefined;
    let inFlight = false;
    const validate = async () => {
      if (inFlight || ticket !== validation.current) return;
      inFlight = true;
      try {
        const token = await verifiedAdminToken(authUserId);
        if (ticket !== validation.current || activeOwner.current !== authUserId) return;
        setAdminShortcut(!!token);
        if (!managing) { setAdminPending(false); return; }
        setIsAdminAuthenticated(!!token);
        if (!token) {
          window.clearInterval(timer);
          adminFetchGeneration.current++;
          setAdminNovels([]); setAdminComments([]); setHiddenNovelIds([]);
          setAdminComplete(false);
          setErrorMsg('管理者権限を確認できませんでした。このアカウントの登録を管理者に確認してください。');
        } else {
          if (timer === undefined) {
            timer = window.setInterval(() => { if (!document.hidden) void validate(); }, 60_000);
            setErrorMsg(null);
          }
        }
        setAdminPending(false);
      } catch {
        if (ticket !== validation.current) return;
        window.clearInterval(timer);
        setAdminShortcut(false);
        setAdminPending(managing);
        if (managing) setErrorMsg('管理者権限の確認に失敗しました。接続を確認してください。');
      } finally { inFlight = false; }
    };
    void validate();
    return () => { validation.current++; window.clearInterval(timer); };
  }, [authUserId, isSupabaseMode, managing, needsShortcut, authRevision, adminRetry]);

  useLayoutEffect(() => {
    if (!isSupabaseMode) return;
    let live = true;
    const suspend = () => {
      if (activeNovelId && !resumePosition.current) resumePosition.current = { id: activeNovelId, y: window.scrollY };
      invalidateViews(); readRequestIdRef.current++;
      if (view === 'admin') validation.current++;
      finishHomePreview();
      flushSync(() => setSuspended(true));
    };
    const hide = () => {
      if (!document.hidden || view === 'post') return;
      // Let the draft editor capture focus and start its encrypted checkpoint first.
      if (view === 'admin') queueMicrotask(() => { if (live && document.hidden) suspend(); });
      else suspend();
    };
    const offline = () => { if (view !== 'post') suspend(); };
    document.addEventListener('visibilitychange', hide);
    window.addEventListener('offline', offline);
    window.addEventListener('pagehide', suspend);
    const unsubscribe = observeVisibility(() => flushSync(() => {
      if (!document.hidden) setSuspended(false);
      if (activeNovelId && !resumePosition.current) resumePosition.current = { id: activeNovelId, y: window.scrollY };
      invalidateViews();
      finishHomePreview();
      readRequestIdRef.current++;
      if (view === 'admin' && activeOwner.current) {
        validation.current++;
        setAdminPending(true);
        setAdminRetry(v => v + 1);
      }
      if (activeNovelId && (view === 'read' || view === 'ryuseigai-read')) setChecking(true);
      if (view !== 'admin' && view !== 'post') setRevision(v => v + 1);
    }));
    return () => {
      live = false;
      unsubscribe();
      document.removeEventListener('visibilitychange', hide);
      window.removeEventListener('offline', offline);
      window.removeEventListener('pagehide', suspend);
    };
  }, [isSupabaseMode, view, activeNovelId]);

  useEffect(() => {
    if (!isSupabaseMode || (view !== 'read' && view !== 'ryuseigai-read')) return;
    const timer = window.setInterval(() => {
      if (!document.hidden) setReadRefresh(value => value + 1);
    }, 30_000);
    return () => window.clearInterval(timer);
  }, [isSupabaseMode, view]);

  // A previous visit cannot authorize this visit, even within the cache TTL.
  useLayoutEffect(() => {
    if (!isSupabaseMode) return;
    if (view !== 'read' && view !== 'ryuseigai-read') return;
    if (!activeNovelId) return;

    setChecking(false);
    setReadCommentsLoadFailed(false);

    evictNovelReadCache(activeNovelId);
    resumePosition.current = undefined;
    setNetworkFailure(false);

    setReadNovel(null);
    setReadComments([]);
    setIsLoading(true);
  }, [view, activeNovelId, isSupabaseMode]);

  useEffect(() => {
    if (!isSupabaseMode) return;
    if (view !== 'read' && view !== 'ryuseigai-read') return;
    if (!activeNovelId) return;

    const requestId = ++readRequestIdRef.current;
    setMissing(undefined);
    setHiddenAccess(undefined);
    if (readNovelRef.current?.isHidden) setReadComments([]);
    const novelId = activeNovelId;

    const fail = (unavailable = false) => {
      if (requestId !== readRequestIdRef.current) return;
      evictNovelReadCache(novelId);
      clearNovelListCache();
      setNetworkFailure(!unavailable);
      setReadNovel(null); setReadComments([]);
      setChecking(false); setIsLoading(false);
    };
    void loadNovelForRead(novelId, {
      onNovel: novel => {
        if (requestId !== readRequestIdRef.current) return;
        if (checking) setReadComments([]);
        setReadNovel(novel);
        setNetworkFailure(false);
        setChecking(false); setIsLoading(false);
      },
    }).then(result => {
      if (requestId !== readRequestIdRef.current) return;
      if (!result.ok) {
        fail(result.unavailable);
        if (result.unavailable) setMissing({id:novelId,request:requestId});
        return;
      }
      setNetworkFailure(false);
      setReadNovel(result.novel);
      setReadComments(result.comments);
      setReadCommentsLoadFailed(!!result.commentsFailed);
      setChecking(false); setIsLoading(false);
    }).catch(() => fail());
    return () => { readRequestIdRef.current += 1; };
  }, [view, activeNovelId, isSupabaseMode, readRefresh, revision]);

  // A public miss is the only path to a private reader. Never promote a
  // network error into an authenticated retry or reuse a shortcut decision.
  useEffect(() => {
    if (!missing || missing.id !== activeNovelId || missing.request !== readRequestIdRef.current) return;
    if (!authUserId) { setIsLoading(false); return; }
    const generation = authGeneration.current;
    let live = true;
    const current = () => live && generation === authGeneration.current &&
      activeOwner.current === authUserId && missing.request === readRequestIdRef.current;
    setIsLoading(true);
    void (async () => {
      const token = await verifiedAdminToken(authUserId);
      if (!current()) return;
      if (!token) { setAdminShortcut(false); return; }
      const result = await loadHiddenNovel(missing.id,token);
      if (!current()) return;
      if (!result.ok) { setNetworkFailure(!result.unavailable); return; }
      setHiddenAccess({owner:authUserId,request:missing.request});
      setReadComments(result.comments);
      setReadCommentsLoadFailed(!!result.commentsFailed);
      setReadNovel(result.novel);
      setNetworkFailure(false);
    })().catch(() => { if (current()) setNetworkFailure(true); })
      .finally(() => { if (current()) setIsLoading(false); });
    return () => { live = false; };
  }, [missing, activeNovelId, authUserId, authRevision]);

  // 管理画面で権限を確認してから管理用一覧を取得する。
  useEffect(() => {
    if (isSupabaseMode && view === 'admin' && isAdminAuthenticated) {
      fetchAllForAdmin();
    }
  }, [view, isAdminAuthenticated, isSupabaseMode]);

  useEffect(() => {
    const parseRoute = () => {
      // GitHub Pages 404.html リダイレクト処理
      const stored = browserValue('sessionStorage', '__spa_path');
      if (stored) {
        sessionStorage.removeItem('__spa_path');
        window.history.replaceState({}, '', stored);
      }

      // 旧ハッシュURL互換: #read/123 等を /read/123 にリダイレクト
      const newPath = getLegacyHashPath(window.location.hash, BASE_PATH);
      if (newPath) {
        window.history.replaceState({}, '', newPath);
      }

      const route = parseAppRoute(window.location.pathname, BASE_PATH);
      if (route.view === 'admin') {
        if (!isSupabaseMode && !localAdminPassword) {
          setErrorMsg('管理画面は無効です。オフライン運用では VITE_ADMIN_PASSWORD を設定してください。');
          setView('list');
          navigate('/');
          return;
        }
      }
      setView(route.view);
      setActiveNovelId(route.activeNovelId);
      if (route.page !== null) setCurrentPage(route.page);
    };

    parseRoute();
    window.addEventListener('popstate', parseRoute);
    return () => window.removeEventListener('popstate', parseRoute);
  }, [isSupabaseMode]);

  useEffect(() => {
    if ((view === 'read' || view === 'ryuseigai-read') && activeNovelId) {
      window.scrollTo(0, 0);
    }
  }, [activeNovelId, view]);

  useEffect(() => {
    if (isSupabaseMode || !isLocalDataLoaded) return;
    try { localStorage.setItem(HIDDEN_IDS_STORAGE_KEY, JSON.stringify(hiddenNovelIds)); } catch { setListNotice("端末に保存できません。"); }
  }, [hiddenNovelIds, isLocalDataLoaded, isSupabaseMode]);

  useEffect(() => {
    saveReaderIndentMode(readerIndentMode);
  }, [readerIndentMode]);

  const loadFromLocalStorage = () => {
    const savedNovels = localStorage.getItem(scopedStorageKey('bunsho_novels_v2'));
    const savedComments = localStorage.getItem(scopedStorageKey('bunsho_comments_v2'));
    setNovels(savedNovels ? JSON.parse(savedNovels) : localSeedNovels);
    setComments(savedComments ? JSON.parse(savedComments) : SEED_COMMENTS);
  };

  // --- Supabase: 全件取得（管理画面用） ---
  const fetchAllForAdmin = async () => {
    if (!supabase || !authUserId || authUserId !== activeOwner.current) return false;

    setAdminComplete(false);
    const generation = ++adminFetchGeneration.current;
    setIsLoading(true);
    try {
      const mappedNovels = await adminIndex(authUserId);
      if (generation !== adminFetchGeneration.current) return false;
      setAdminComplete(true);
      setAdminNovels(mappedNovels);
      setAdminComments([]);
      const serverHiddenIds = mappedNovels.filter((n) => n.isHidden).map((n) => n.id);
      setHiddenNovelIds(serverHiddenIds);
      return true;
    } catch {
      if (generation === adminFetchGeneration.current) setErrorMsg('管理データの取得に失敗しました。');
      return false;
    } finally {
      if (generation === adminFetchGeneration.current) setIsLoading(false);
    }
  };


  useEffect(() => {
    if (!isSupabaseMode && isLocalDataLoaded) {
      try { localStorage.setItem(scopedStorageKey('bunsho_novels_v2'), JSON.stringify(novels)); } catch { setListNotice("端末に保存できません。"); }
    }
  }, [novels, isLocalDataLoaded, isSupabaseMode]);

  useEffect(() => {
    if (!isSupabaseMode && isLocalDataLoaded) {
      try { localStorage.setItem(scopedStorageKey('bunsho_comments_v2'), JSON.stringify(comments)); } catch { setListNotice("端末に保存できません。"); }
    }
  }, [comments, isLocalDataLoaded, isSupabaseMode]);

  const incrementViewCount = async (id: string) => {
    if (isSupabaseMode) {
      if (publicReader) {
        await publicReader.rpc('increment_novel_view', { target_novel_id: id });
      }
    } else {
      setNovels((prev) => prev.map((n) => (n.id === id ? { ...n, viewCount: n.viewCount + 1 } : n)));
    }
  };

  const handlePost = async (novel: Novel, checkOnly = false): Promise<SubmitResult> => {
    const novelToSave: Novel = {
      ...novel,
      date: getJSTISOString(),
      commentCount: 0,
      voteCount: 0,
      voteSum: 0,
    };
    if (isSupabaseMode && supabase) {
      const payload = {
        id: novelToSave.id,
        title: novelToSave.title,
        description: novelToSave.description || null,
        author_message: novelToSave.authorMessage || null,
        author: novelToSave.author,
        body: novelToSave.body,
        author_indent_mode: novelToSave.authorIndentMode ?? 'none',
        date: novelToSave.date,
      };
      const { error, notice } = checkOnly ? {error:{code:''},notice:undefined} : await insertNovelWithAuthorIndentFallback(
        supabase.from('novels'),
        payload,
        novelToSave.authorIndentMode ?? 'none',
      );

      if (error) {
        if (['23502','23514','22001','42501'].includes(error.code ?? '')) {
          return { ok:false, rejected:true, message:'今回の投稿は拒否されました。入力内容と投稿権限を確認してください。原稿は保持しています。' };
        }
        // Compare only public fields. A collision or hidden row never confirms delivery.
        const { data: existing } = await supabase.from('novels')
          .select('id,title,body,author,description,author_message,author_indent_mode')
          .eq('id', payload.id).eq('is_hidden', false).eq('is_ryuseigai', false).maybeSingle();
        if (!existing || existing.id !== payload.id || existing.title !== payload.title ||
          existing.body !== payload.body || existing.author !== payload.author ||
          existing.description !== payload.description || existing.author_message !== payload.author_message ||
          existing.author_indent_mode !== payload.author_indent_mode) {
          return { ok: false, message: '投稿完了を確認できません。原稿は保持しています。内容を変えずに再試行してください。' };
        }
      }

      announceChange();
      return { ok: true, novelId: novelToSave.id, notice };
    } else {
      if (checkOnly || novels.some(n=>n.id===novel.id)) {
        const found = novels.find(n=>n.id===novel.id && !n.isHidden && !n.isRyuseigai);
        return found && found.body===novel.body && found.title===novel.title && found.author===novel.author &&
          found.description===novel.description && found.authorMessage===novel.authorMessage && found.authorIndentMode===novel.authorIndentMode
          ? {ok:true,novelId:novel.id} : {ok:false,message:'投稿完了を確認できません。'};
      }
      if (!isLocalDataLoaded) return { ok: false, message: '保存領域を確認できません。原稿を手元に保管してください。' };
      try { localStorage.setItem(scopedStorageKey('bunsho_novels_v2'), JSON.stringify([novelToSave, ...novels])); }
      catch { return { ok: false, rejected:true, message: '端末に保存できません。原稿は保持されています。' }; }
      setNovels([novelToSave, ...novels]);
    }
    return { ok: true, novelId: novelToSave.id };
  };

  const handleComment = useCallback(async (comment: Comment): Promise<boolean> => {
    const commentToSave = { ...comment, date: getJSTISOString() };
    if (isSupabaseMode && supabase) {
      const owner = activeOwner.current;
      const request = readRequestIdRef.current;
      const { error } = await supabase.from('comments').insert([
        {
          id: commentToSave.id,
          novel_id: commentToSave.novelId,
          name: commentToSave.name || '名無し',
          text: commentToSave.text,
          date: commentToSave.date,
          vote: commentToSave.vote,
          edition_no: commentToSave.edition,
        },
      ]);
      if (error) {
        return false;
      }
      if (owner !== activeOwner.current || request !== readRequestIdRef.current) {
        announceChange();
        setRevision(v => v + 1);
        return true;
      }
      evictNovelReadCache(commentToSave.novelId);
      announceChange();
      if (readNovelRef.current?.id !== commentToSave.novelId) return true;
      setReadComments((prev) => {
        if (readNovelRef.current?.id !== commentToSave.novelId) return prev;
        return [...prev, commentToSave];
      });
    } else {
      setComments((prev) => [...prev, commentToSave]);
    }
    return true;
  }, [isSupabaseMode]);


  type EditorialFields = Pick<Novel, 'title' | 'description' | 'authorMessage' | 'author' | 'body'>;
  const mutateNovel = async (id: string, operation: string, patch: unknown = null) => {
    const generation = adminFetchGeneration.current;
    if (!authUserId || activeOwner.current !== authUserId) throw new Error('本人確認が必要です。');
    const { data: {session} } = await supabase!.auth.getSession();
    if (session?.user.id !== authUserId || generation !== adminFetchGeneration.current) throw new Error('本人確認が必要です。');
    const options = patch as {ids?:string[];value?:boolean} | null;
    const targets = (options?.ids ?? [id]).map(key => {
      const n = adminNovels.find(row=>row.id===key);
      if (!n?.revision || !adminComplete || adminPending) throw Error('一覧の再確認が必要です。');
      return {id:key,revision:n.revision,hidden:n.isHidden,archive:n.isRyuseigai,comments:n.commentCount};
    });
    if (targets.length > 100) throw Error('一括変更は100件までです。');
    const op = crypto.randomUUID();
    rememberOperation(authUserId,op);
    const { data, error } = await supabase!.rpc('admin_novel_mutate', {
      target_id: id, operation, expected:targets, patch:{op,value:options?.value}
    })
      .setHeader('Authorization', 'Bearer ' + session.access_token);
    if (generation !== adminFetchGeneration.current || activeOwner.current !== authUserId) throw new Error('管理者を再確認してください。');
    if ((!error && data===true) || ['40001','42501','22023'].includes(error?.code ?? '')) forgetOperation(authUserId,op);
    if (error || data !== true) throw new Error(error?.code === '40001'
      ? '作品が更新または削除されています。入力を保持して最新版を確認してください。'
      : '処理結果を確認できませんでした。操作履歴と一覧をご確認ください。');
  };
  const handleEditNovel = async (id: string, patch: EditorialFields, _original: EditorialFields) => {
    if (!isAdminAuthenticated) {
      throw new Error('管理者認証が必要です。');
    }

    if (isSupabaseMode) throw Error('記事の編集画面から再度操作してください。');
    setNovels((prev) => editNovelInList(prev, id, patch));
    evictNovelReadCache(id);
    announceChange();
  };

  const handleDeleteNovel = async (id: string) => {
    if (!isAdminAuthenticated) {
      throw new Error('管理者認証が必要です。');
    }

    if (isSupabaseMode && supabase) {
      const row = adminNovels.find(n=>n.id===id);
      await mutateNovel(id, row?.trashedAt ? 'restore' : 'trash');
      setAdminNovels(prev=>prev.map(n=>n.id===id ? {...n,trashedAt:n.trashedAt ? null : new Date().toISOString(),
        isHidden:true, revision:n.revision!+1} : n));
      setHiddenNovelIds(prev=>toggleHiddenNovelId(prev,id,true));
      evictNovelReadCache(id); announceChange(); return;
    }

    if (!isSupabaseMode) {
      const nextState = deleteNovelAndComments(novels, comments, id);
      setNovels(nextState.novels);
      setComments(nextState.comments);
    }
    setHiddenNovelIds((prev) => prev.filter((hiddenId) => hiddenId !== id));
    evictNovelReadCache(id);
    announceChange();
    if (activeNovelId === id) {
      navigate('/');
    }
  };

  const handleToggleHideNovel = async (id: string, nextHidden: boolean) => {
    if (!isAdminAuthenticated) {
      throw new Error('管理者認証が必要です。');
    }

    if (isSupabaseMode && supabase) {
      await mutateNovel(id, 'hide', { value: nextHidden });
    }
    setHiddenNovelIds((prev) => toggleHiddenNovelId(prev, id, nextHidden));
    if (isSupabaseMode) {
      setAdminNovels((prev) => prev.map((n) => (n.id === id ? { ...n, isHidden: nextHidden, revision:n.revision && n.revision+Number(n.isHidden!==nextHidden) } : n)));
    } else {
      setNovels((prev) => prev.map((n) => (n.id === id ? { ...n, isHidden: nextHidden, revision:n.revision && n.revision+Number(n.isHidden!==nextHidden) } : n)));
    }

    evictNovelReadCache(id);
    announceChange();
  };

  const handleBulkToggleHide = async (ids: string[], nextHidden: boolean) => {
    if (!isAdminAuthenticated) {
      throw new Error('管理者認証が必要です。');
    }

    if (isSupabaseMode && supabase) {
      await mutateNovel('', 'bulk_hide', { ids, value: nextHidden });
    }
    setHiddenNovelIds((prev) => {
      let next = [...prev];
      for (const id of ids) {
        next = toggleHiddenNovelId(next, id, nextHidden);
      }
      return next;
    });
    if (isSupabaseMode) {
      setAdminNovels((prev) => prev.map((n) => (ids.includes(n.id) ? { ...n, isHidden: nextHidden, revision:n.revision && n.revision+Number(n.isHidden!==nextHidden) } : n)));
    } else {
      setNovels((prev) => prev.map((n) => (ids.includes(n.id) ? { ...n, isHidden: nextHidden, revision:n.revision && n.revision+Number(n.isHidden!==nextHidden) } : n)));
    }

    for (const id of ids) evictNovelReadCache(id);
    announceChange();
  };

  const handleResetSeedData = () => {
    if (!isAdminAuthenticated) {
      alert('管理者認証が必要です。');
      return;
    }

    if (!window.confirm(`テスト用ダミーデータ（${localSeedNovels.length}件）に戻します。現在のローカルデータは上書きされます。よろしいですか？`)) return;

    setNovels(localSeedNovels);
    setComments(SEED_COMMENTS);
    setHiddenNovelIds([]);
    alert('ダミーデータを再投入しました。');
  };

  // --- 流星垓送りトグル ---
  const handleToggleRyuseigai = async (id: string, nextRyuseigai: boolean) => {
    if (!isAdminAuthenticated) {
      throw new Error('管理者認証が必要です。');
    }

    if (isSupabaseMode && supabase) {
      await mutateNovel(id, 'ryuseigai', { value: nextRyuseigai });
    }
    if (isSupabaseMode) {
      setAdminNovels((prev) => prev.map((n) => (n.id === id ? { ...n, isRyuseigai: nextRyuseigai, revision:n.revision && n.revision+Number(n.isRyuseigai!==nextRyuseigai) } : n)));
      setNovels((prev) => prev.map((n) => (n.id === id ? { ...n, isRyuseigai: nextRyuseigai, revision:n.revision && n.revision+Number(n.isRyuseigai!==nextRyuseigai) } : n)));
    } else {
      setNovels((prev) => prev.map((n) => (n.id === id ? { ...n, isRyuseigai: nextRyuseigai, revision:n.revision && n.revision+Number(n.isRyuseigai!==nextRyuseigai) } : n)));
    }

    evictNovelReadCache(id);
    announceChange();
  };

  // --- 検索ハンドラ ---
  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    setSearchQuery(searchInput);
    setCurrentPage(1);
  };

  const handleSearchClear = () => {
    setSearchInput('');
    setSearchQuery('');
    setCurrentPage(1);
  };

  const helpDialog = useRef<HTMLDialogElement>(null);
  const helpOpener = useRef<HTMLButtonElement | null>(null);
  const openReaderSettings = useCallback((event: React.MouseEvent<HTMLButtonElement>) => {
    helpOpener.current = event.currentTarget;
    setShowHelp(true);
  }, []);

  useEffect(() => {
    if (typeof requestIdleCallback === 'function') {
      const id = requestIdleCallback(preloadReaders);
      return () => cancelIdleCallback(id);
    }
    const timer = window.setTimeout(preloadReaders, 200);
    return () => window.clearTimeout(timer);
  }, []);

  // --- ページング計算（モード分岐） ---
  const visibleNovels = useMemo(() => {
    let list = novels.filter((novel) => !hiddenNovelIds.includes(novel.id) && !novel.isRyuseigai);
    // オフラインモード: クライアント側で検索フィルタ
    if (!isSupabaseMode && searchQuery.trim()) {
      const q = searchQuery.trim().toLowerCase();
      list = list.filter((n) => n.title.toLowerCase().includes(q) || n.author.toLowerCase().includes(q));
    }
    // 新着順（投稿日時降順）で統一
    return [...list].sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
  }, [novels, hiddenNovelIds, isSupabaseMode, searchQuery]);

  // --- 流星垓作品（オフラインモード用） ---
  const offlineRyuseigaiNovels = useMemo(() => {
    if (isSupabaseMode) return [];
    return novels.filter((n) => n.isRyuseigai && !hiddenNovelIds.includes(n.id));
  }, [novels, hiddenNovelIds, isSupabaseMode]);

  const totalNovelCount = isSupabaseMode ? supabaseTotalCount : visibleNovels.length;

  // Supabaseモード: サーバーが総件数を返す / オフライン: クライアント計算
  const totalPages = Math.max(1, Math.ceil(totalNovelCount / NOVELS_PER_PAGE));
  const clampedPage = Math.min(currentPage, totalPages);

  // オフラインモード: クライアントでスライス
  const pagedNovels = useMemo(
    () => visibleNovels.slice((clampedPage - 1) * NOVELS_PER_PAGE, clampedPage * NOVELS_PER_PAGE),
    [visibleNovels, clampedPage],
  );

  const offlineListState = useMemo((): NovelListState => {
    if (pagedNovels.length === 0 && visibleNovels.length === 0) {
      return { status: 'empty' };
    }
    return {
      status: 'success',
      items: novelsToSummaries(pagedNovels, comments),
      totalCount: visibleNovels.length,
    };
  }, [pagedNovels, comments, visibleNovels]);

  const offlineRyuseigaiListState = useMemo((): NovelListState => {
    if (offlineRyuseigaiNovels.length === 0) {
      return { status: 'empty' };
    }
    return {
      status: 'success',
      items: novelsToSummaries(offlineRyuseigaiNovels, []),
      totalCount: offlineRyuseigaiNovels.length,
    };
  }, [offlineRyuseigaiNovels]);

  const listStateForView = isSupabaseMode ? supabaseListState : offlineListState;
  const countUnavailable = isSupabaseMode
    ? listStateForView.status === 'loading' || listStateForView.status === 'error'
    : !isLocalDataLoaded;
  const ryuseigaiListStateForView = isSupabaseMode ? supabaseRyuseigaiListState : offlineRyuseigaiListState;

  // 作品閲覧: Supabaseモードは readNovel（ID一致時のみ） / オフラインは visibleNovels から検索
  const activeNovel = isSupabaseMode
    ? (readNovel?.id === activeNovelId && (!readNovel.isHidden ||
        (hiddenAccess && hiddenAccess.owner === authUserId && hiddenAccess.request === missing?.request)) ? readNovel : null)
    : visibleNovels.find((n) => n.id === activeNovelId) ?? null;
  const activeComments = isSupabaseMode
    ? (readNovel?.id === activeNovelId ? readComments : [])
    : comments.filter((c) => c.novelId === activeNovelId);

  // 流星垓作品閲覧: 本文を共通キャッシュから取得する。
  const activeRyuseigaiNovel = isSupabaseMode
    ? (activeNovel?.isRyuseigai ? activeNovel : null)
    : offlineRyuseigaiNovels.find((n) => n.id === activeNovelId) ?? null;
  const movedNovelId = view === 'read' ? activeRyuseigaiNovel?.id : undefined;
  const countedNovelId = view === 'read' && activeNovel && !activeNovel.isHidden && !activeNovel.isRyuseigai ? activeNovel.id : null;

  useLayoutEffect(() => {
    if (movedNovelId) navigate(`/ryuseigai/read/${encodeURIComponent(movedNovelId)}`, { replace: true });
  }, [movedNovelId]);

  // Count the visit once even if a refresh temporarily drops the cached article.
  const countedVisit = useRef<string | null>(null);
  useEffect(() => {
    if (view !== 'read' || activeNovelId !== countedVisit.current) countedVisit.current = null;
    if (!countedNovelId || countedNovelId !== activeNovelId || countedVisit.current === countedNovelId) return;
    countedVisit.current = countedNovelId;
    void incrementViewCount(countedNovelId);
  }, [view, activeNovelId, countedNovelId]);

  // SEO: document.title / meta / canonical / favicon / JSON-LD を動的切替
  useLayoutEffect(() => {
    const SITE_NAME = '文章アリの穴NEO';
    const BASE_URL = 'https://ari.denmei.org/';
    const defaultTitle = SITE_NAME;
    const defaultDesc = '文章アリの穴NEO - 匿名投稿・添削できる修行場所。2005年のテキスト投稿サイト「文章アリの穴」をオマージュした再現サイト。';
    const defaultIcon = "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'><text y='.9em' font-size='90'>🐜</text></svg>";

    const ryuseigaiTitle = '流星垓';
    const ryuseigaiDesc = 'ここに捨てられたものは、まだ息をしている。救済はない。ただ、在る。';
    const ryuseigaiIcon = "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'><text y='.9em' font-size='90'>☄️</text></svg>";

    // 現在閲覧中の作品（通常 or 流星垓）
    const displayed = view === 'read' ? activeNovel : view === 'ryuseigai-read' ? activeRyuseigaiNovel : null;
    const readingNovel = suspended || checking || displayed?.isHidden ? null : displayed;
    const isRyuseigaiView = view === 'ryuseigai' || view === 'ryuseigai-read' || !!movedNovelId;
    let canonicalUrl: string | undefined;
    if (readingNovel && !readingNovel.isHidden && !isRyuseigaiView) {
      canonicalUrl = `${BASE_URL}read/${encodeURIComponent(readingNovel.id)}`;
    } else if (view === 'list' && currentPage === 1) {
      canonicalUrl = BASE_URL;
    }

    let title: string;
    let desc: string;
    let icon: string;

    if (readingNovel) {
      // 記事個別: 「作品名｜作者名 - サイト名」
      const authorDisplay = readingNovel.author || '名無し';
      title = `${readingNovel.title}｜${authorDisplay} - ${SITE_NAME}`;
      // 本文冒頭120文字を description に（脚注記法・URL除去）
      const plainBody = annotationSummary(readingNovel.body)
        .replace(/https?:\/\/[^\s]+/g, '')
        .replace(/[\n\r\u3000\t]/g, ' ')
        .trim();
      desc = plainBody.slice(0, 120) || defaultDesc;
      icon = isRyuseigaiView ? ryuseigaiIcon : defaultIcon;
    } else if (isRyuseigaiView) {
      title = ryuseigaiTitle;
      desc = ryuseigaiDesc;
      icon = ryuseigaiIcon;
    } else {
      title = view === 'post' ? '新規投稿 - ' + SITE_NAME :
        view === 'admin' ? '管理画面 - ' + SITE_NAME :
        currentPage > 1 ? currentPage + 'ページ - ' + SITE_NAME : defaultTitle;
      desc = defaultDesc;
      icon = defaultIcon;
    }

    document.title = title;

    const metaDesc = document.querySelector('meta[name="description"]');
    if (metaDesc) metaDesc.setAttribute('content', desc);

    const ogTitle = document.querySelector('meta[property="og:title"]');
    if (ogTitle) ogTitle.setAttribute('content', isRyuseigaiView ? ryuseigaiTitle : title);

    const ogDesc = document.querySelector('meta[property="og:description"]');
    if (ogDesc) ogDesc.setAttribute('content', isRyuseigaiView ? ryuseigaiDesc : desc);

    const ogUrl = document.querySelector('meta[property="og:url"]');
    if (ogUrl) ogUrl.setAttribute('content', canonicalUrl ?? BASE_URL);

    const existingRobots = document.head.querySelector<HTMLMetaElement>('meta[name="robots"]');
    if (isRyuseigaiView) {
      const robots = existingRobots ?? document.createElement('meta');
      robots.name = 'robots';
      robots.content = 'noindex, nosnippet';
      if (!existingRobots) document.head.appendChild(robots);
    } else {
      existingRobots?.remove();
    }

    const existingCanonical = document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
    if (canonicalUrl) {
      const canonical = existingCanonical ?? document.createElement('link');
      canonical.rel = 'canonical';
      canonical.href = canonicalUrl;
      if (!existingCanonical) document.head.appendChild(canonical);
    } else {
      existingCanonical?.remove();
    }

    const favicon = document.querySelector('link[rel="icon"]') as HTMLLinkElement | null;
    if (favicon) favicon.href = icon;

    // JSON-LD 構造化データ（記事閲覧時のみ）
    const existingLd = document.getElementById('seo-jsonld');
    if (existingLd) existingLd.remove();

    if (readingNovel && canonicalUrl) {
      const ld = {
        '@context': 'https://schema.org',
        '@type': 'Article',
        headline: readingNovel.title,
        author: { '@type': 'Person', name: readingNovel.author || '名無し' },
        datePublished: readingNovel.date ? readingNovel.date.slice(0, 10) : undefined,
        description: desc,
        mainEntityOfPage: { '@type': 'WebPage', '@id': canonicalUrl },
        publisher: { '@type': 'Organization', name: SITE_NAME },
      };
      const script = document.createElement('script');
      script.type = 'application/ld+json';
      script.id = 'seo-jsonld';
      script.textContent = JSON.stringify(ld);
      document.head.appendChild(script);
    }
  }, [view, currentPage, activeNovel, activeRyuseigaiNovel, movedNovelId, checking, suspended]);

  const handleAdminLogin = async (e: React.FormEvent) => {
    e.preventDefault();

    if (isSupabaseMode && supabase) {
      const { error } = await supabase.auth.signInWithPassword({
        email: adminEmailInput.trim(),
        password: adminPassInput,
      });
      if (error) {
        setAdminPassInput(''); alert('管理ログインに失敗しました。');
        return;
      }

      setAdminEmailInput('');
      setAdminPassInput('');
      return;
    }

    if (!localAdminPassword) {
      alert('管理画面が無効です。環境変数 VITE_ADMIN_PASSWORD を設定してください。');
      return;
    }
    if (adminPassInput !== localAdminPassword) {
      alert('管理パスワードが違います。');
      return;
    }

    setIsAdminAuthenticated(true);
    sessionStorage.setItem(ADMIN_AUTH_STORAGE_KEY, String(Date.now()));
    setAdminPassInput('');
  };

  const handleAdminLogout = async () => {
    adminFetchGeneration.current++;
    activeOwner.current = null; setAuthUserId(null);
    authGeneration.current++; validation.current++; sessionToken.current=undefined;
    setAdminShortcut(false); setAdminPending(false);
    setReadNovel(null); setReadComments([]); setHiddenNovelIds([]); setChecking(false);
    setIsAdminAuthenticated(false); setAdminComplete(false);
    setAdminNovels([]);
    setAdminComments([]);
    if (isSupabaseMode && supabase) {
      try {
        const { error } = await supabase.auth.signOut();
        if (error) throw error;
      } catch {
        setErrorMsg('ログアウトを確認できません。接続を確認して再ログインし、ログアウトしてください。');
      }
    }
    sessionStorage.removeItem(ADMIN_AUTH_STORAGE_KEY);
    setIsAdminAuthenticated(false);
    setAdminEmailInput('');
    setAdminPassInput('');
  };

  const masked = isSupabaseMode && (suspended || (view === 'admin' ? adminPending :
    (view === 'read' || view === 'ryuseigai-read') && (checking || (readNovel?.isHidden && adminPending))));
  usePageFocus(window.location.pathname, !!masked);
  useLayoutEffect(() => {
    const dialog = helpDialog.current;
    if (!showHelp || !dialog || masked || !dialog.isConnected) return;
    dialog.showModal();
    return () => {
      dialog.close();
      if (helpOpener.current?.isConnected && !document.hidden) helpOpener.current.focus({preventScroll:true});
    };
  }, [showHelp, masked]);
  useLayoutEffect(() => {
    const position = resumePosition.current;
    if (!masked && position && activeNovel?.id === position.id) {
      resumePosition.current = undefined;
      window.scrollTo(0, position.y);
    }
  }, [masked, activeNovel]);
  return (
    <>
    {masked && <style>{'body > .footnote-tooltip { display:none !important }'}</style>}
    {masked && <DelayedNotice pending={!errorMsg && navigator.onLine}><div role="status">{errorMsg || '表示権限を確認しています。'} <button type="button" onClick={() => {
      if (document.hidden) return;
      setSuspended(false);
      if (managing) {
        setAdminPending(!!activeOwner.current);
        setAdminRetry(v => v + 1);
      } else {
        if (activeNovelId) setChecking(true);
        setRevision(v => v + 1);
      }
    }}>再確認</button></div></DelayedNotice>}
    <ProtectedView masked={!!masked}>
    <div className={`site-shell${view === 'admin' ? ' admin-workspace' : ''}${view === 'ryuseigai' || view === 'ryuseigai-read' ? ' site-shell-ryuseigai' : ''}`}>
      <a href="#main-content" tabIndex={0} className="skip-link">本文へスキップ</a>
      <div className="site-panel">
        {/* 作品ページ（read/post）と流星垓には通常ヘッダを表示しない */}
        {view === 'admin' && <header className="admin-topbar"><strong><a href={BASE_PATH + '/'} onClick={e => { e.preventDefault(); void leaveDrafts(() => navigate('/')); }}>アリの穴NEO</a> <span>管理</span></strong><a href={BASE_PATH + '/'} onClick={e => { e.preventDefault(); void leaveDrafts(() => navigate('/')); }}>サイトを見る</a>{isAdminAuthenticated && <button onClick={() => void leaveDrafts(() => void handleAdminLogout())}>ログアウト</button>}</header>}
        {view !== 'admin' && view !== 'read' && view !== 'post' && view !== 'ryuseigai' && view !== 'ryuseigai-read' && (<>
        {/* 上部ナビ (右寄せ: オリジナルCGI準拠) */}
        <nav className="top-nav" aria-label="メインメニュー">
          {isSupabaseMode && adminShortcut
            ? <a href={BASE_PATH + '/admin?draft=new'} onClick={e => { e.preventDefault(); navigate('/admin?draft=new'); }}>新しい原稿</a>
            : <a href={BASE_PATH + '/post'} onClick={e => { e.preventDefault(); navigate('/post'); }}>新規投稿</a>}
          <a href={BASE_PATH + '/admin'} onClick={e => { e.preventDefault(); navigate('/admin'); }}>管理者用</a>
          <button type="button" className="help-link-btn" aria-haspopup="dialog" onClick={openReaderSettings}>設定 / ヘルプ</button>
          {(isSupabaseMode ? adminShortcut : isAdminAuthenticated) && (
            <button type="button" className="help-link-btn" onClick={handleAdminLogout}>ログアウト</button>
          )}
        </nav>

        {/* タイトル領域 (中央) */}
        <div className="site-pretitle">２ｃｈ文章</div>
        <h1 className="site-title" tabIndex={-1}>
          <a href={BASE_PATH + '/'} onClick={(e) => { e.preventDefault(); navigate('/'); }}>アリの穴NEO</a>
        </h1>
        <div className="site-subtitle">
          匿名投稿・添削できる修行場所<span className="subtitle-period">。</span>
          <span className="subtitle-caution">煽り・罵倒は覚悟の上で</span>
        </div>

        </>)}

        {errorMsg && <div className="error-box" role="alert">{errorMsg}</div>}
        {view === 'list' && listNotice && (
          <div className="form-message form-message--info" role="status" aria-live="polite">
            {listNotice}
          </div>
        )}

        <main id="main-content" tabIndex={-1}>

        {view === 'list' && (
          <div className="list-toolbar">
            <div className="stats-row">
              <span role="status" aria-atomic="true">
                {countUnavailable
                  ? listStateForView.status === 'loading' ? null : '全 ― 作品'
                  : isSupabaseMode || visibleNovels.length === novels.length
                    ? `全 ${totalNovelCount} 作品`
                    : `全 ${novels.length} 作品中 ${visibleNovels.length} 表示`}
                {!countUnavailable && totalPages > 1 && ` [ ${clampedPage}/${totalPages} ページ ]`}
              </span>
              <span>
                モード: {isSupabaseMode ? 'オンライン' : 'オフライン'} / 管理人: アリOB
              </span>
            </div>
            <form className="search-bar" onSubmit={handleSearch} role="search" aria-label="作品検索">
              <input
                type="text"
                className="search-input"
                aria-label="タイトル / 作者で検索"
                placeholder="タイトル / 作者で検索"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
              />
              <button type="submit" className="classic-button">検索</button>
              {searchQuery && <button type="button" className="classic-button" onClick={handleSearchClear}>解除</button>}
            </form>
          </div>
        )}

        {view === 'list' && (
          <NovelList
            state={listStateForView}
            onRetry={isSupabaseMode ? refreshList : undefined}
            onPrefetch={isSupabaseMode ? preloadReaders : undefined}
          />
        )}
        {view === 'list' && totalPages > 1 && (
          <nav className="pagination" aria-label="ページナビゲーション">
            {clampedPage > 1 && (
              <a href={BASE_PATH + `/page/${clampedPage - 1}`} onClick={(e) => { e.preventDefault(); navigate(`/page/${clampedPage - 1}`); }} className="pagination-arrow">&lt;&lt; 前へ</a>
            )}
            <span className="pagination-dots">
              {Array.from({ length: totalPages }, (_, i) => i + 1).map((p) =>
                p === clampedPage
                  ? <span key={p} className="pagination-dot pagination-dot-active" aria-current="page"><span aria-hidden="true">●</span><span className="sr-only">{p}ページ</span></span>
                  : <a key={p} aria-label={`${p}ページへ`} href={BASE_PATH + `/page/${p}`} onClick={(e) => { e.preventDefault(); navigate(`/page/${p}`); }} className="pagination-dot">○</a>
              )}
            </span>
            {clampedPage < totalPages && (
              <a href={BASE_PATH + `/page/${clampedPage + 1}`} onClick={(e) => { e.preventDefault(); navigate(`/page/${clampedPage + 1}`); }} className="pagination-arrow">次へ &gt;&gt;</a>
            )}
          </nav>
        )}
        {view === 'post' && (
          <Suspense fallback={<ViewFallback />}>
            {adminShortcut && isSupabaseMode && <p role="note">一般投稿画面です。端末の一時保存は暗号化されません。非公開原稿は「作品管理」の「新しい原稿」で執筆してください。</p>}
            <PostForm onComplete={() => { setListNotice('投稿が完了しました。'); navigate('/'); }} leaveGuard={draftLeaveGuard} onPost={handlePost} footnoteMode={footnoteMode} />
          </Suspense>
        )}
        {view === 'admin' && !isAdminAuthenticated && (
          <div>
            <h1 tabIndex={-1} className="section-title">管理者ログイン</h1>
            <div style={{ fontSize: 13, marginBottom: 6 }}>{isSupabaseMode ? 'Supabase Auth でログインすると管理機能が有効になります。' : '管理画面はパスワードで保護されています。'}</div>
            <form onSubmit={handleAdminLogin}>
              <table className="form-table">
                <tbody>
                  {isSupabaseMode && (
                    <tr>
                      <td className="form-label">Email</td>
                      <td>
                        <input
                        type="email" aria-label="Email"
                          value={adminEmailInput}
                          onChange={(e) => setAdminEmailInput(e.target.value)}
                          autoComplete="username"
                          style={{ width: 280, maxWidth: '100%' }}
                        />
                      </td>
                    </tr>
                  )}
                  <tr>
                    <td className="form-label">{isSupabaseMode ? 'Password' : '管理PW'}</td>
                    <td>
                      <input
                      type="password" aria-label={isSupabaseMode ? 'Password' : '管理PW'}
                        value={adminPassInput}
                        onChange={(e) => setAdminPassInput(e.target.value)}
                        autoComplete="current-password"
                        style={{ width: 280, maxWidth: '100%' }}
                      />{' '}
                      <button type="submit" className="classic-button">ログイン</button>
                    </td>
                  </tr>
                </tbody>
              </table>
            </form>
          </div>
        )}
        {view === 'admin' && isAdminAuthenticated && (
          <Suspense fallback={<ViewFallback />}>
            <div className={showAdminDrafts?"admin-layout writing":"admin-layout"}><aside className="admin-sidebar">
            {!showAdminDrafts && <button className="admin-primary" type="button" disabled={!isSupabaseMode || !authUserId} onClick={() => void leaveDrafts(() => {setDraftRequest(undefined);setShowAdminDrafts(true);})}>＋ 新しい原稿</button>}
            <button type="button" className="classic-button"
              onClick={() => void leaveDrafts(() => setShowAdminDrafts(false))} aria-current={!showAdminDrafts ? 'page' : undefined}>作品管理</button>
            {isSupabaseMode && <button type="button" className="classic-button" onClick={()=>void leaveDrafts(()=>navigate('/post'))}>一般投稿画面</button>}
            </aside><div className="admin-content">
            {showAdminDrafts && isSupabaseMode && authUserId && <h1 className="sr-only" tabIndex={-1}>管理者用下書き</h1>}
            {showAdminDrafts && isSupabaseMode && authUserId ? <AdminDrafts onEditArticle={id=>void leaveDrafts(()=>{
                if (authUserId && authUserId===activeOwner.current) {
                  setArticleRequest({owner:authUserId,id}); setDraftRequest(undefined); setShowAdminDrafts(false);
                }
              })} request={draftRequest?.owner===authUserId?draftRequest:{id:'new',query:'',cache:[]}} key={authUserId} userId={authUserId} leaveGuard={draftLeaveGuard}
              onPublished={() => { announceChange(); clearNovelReadCache(); void fetchAllForAdmin(); }} /> : (
            <AdminDashboard requestedArticle={articleRequest?.owner===authUserId?articleRequest?.id:undefined}
              consumeRequest={()=>setArticleRequest(undefined)} previous={draftRequest?.owner===authUserId?draftRequest:undefined}
              onDraft={(id,query,cache,filter)=>void leaveDrafts(()=>{if(authUserId && authUserId===activeOwner.current){setDraftRequest({owner:authUserId,id,query,cache,filter});setShowAdminDrafts(true);}})} key={authUserId ?? 'local'} owner={authUserId ?? ''} leaveGuard={draftLeaveGuard}
              pending={adminPending} refreshIndex={fetchAllForAdmin} complete={!isSupabaseMode || adminComplete}
              onCorrected={isSupabaseMode ? async () => { announceChange(); clearNovelReadCache(); return fetchAllForAdmin(); } : undefined}
              novels={isSupabaseMode ? adminNovels : novels}
              comments={isSupabaseMode ? adminComments : comments}
              hiddenNovelIds={hiddenNovelIds}
              onEditNovel={handleEditNovel}
              onDeleteNovel={handleDeleteNovel}
              onToggleHideNovel={handleToggleHideNovel}
              onBulkToggleHide={handleBulkToggleHide}
              onToggleRyuseigai={handleToggleRyuseigai}
              onResetSeedData={handleResetSeedData}
              footnoteMode={footnoteMode}
              onChangeFootnoteMode={(mode) => {
                setFootnoteMode(mode);
                localStorage.setItem(FOOTNOTE_MODE_KEY, mode);
              }}
            />)}
            </div></div>
          </Suspense>
        )}
        {view === 'read' && activeNovel && !movedNovelId && (
          <>
            {readCommentsLoadFailed && (
              <div className="list-status-message list-status-error" role="status">
                感想の読み込みに失敗しました。一覧から開き直すと再取得されます。
              </div>
            )}
            <Suspense fallback={<ViewFallback />}>
              <NovelReader
                key={JSON.stringify([activeNovel.id,readerIdentity])}
                pendingComment={pendingComment}
                novel={activeNovel}
                comments={activeComments}
                onComment={handleComment}
                footnoteMode={footnoteMode}
                indentMode={readerIndentMode}
                onIndentModeChange={setReaderIndentMode}
                onOpenReaderSettings={openReaderSettings}
              />
            </Suspense>
          </>
        )}
        {view === 'read' && !activeNovel && !isLoading && <div style={{ padding: 8 }}>{networkFailure ? '通信に失敗しました。接続を確認してください。' : '投稿が見つからないか、非表示に設定されています。'}{networkFailure && <button type="button" onClick={() => setReadRefresh(v => v+1)}>再読み込み</button>}<a href={BASE_PATH + '/'} onClick={(e) => { e.preventDefault(); navigate('/'); }}>一覧へ戻る</a></div>}
        {view === 'read' && !activeNovel && isLoading && <ViewFallback />}

        {/* 流星垓 */}
        {view === 'ryuseigai' && (
          <RyuseigaiList state={ryuseigaiListStateForView} onPrefetch={isSupabaseMode ? preloadReaders : undefined} />
        )}
        {view === 'ryuseigai-read' && activeRyuseigaiNovel && (
          <Suspense fallback={<ViewFallback />}>
            <RyuseigaiReader
              novel={activeRyuseigaiNovel}
              footnoteMode={footnoteMode}
              indentMode={readerIndentMode}
              onIndentModeChange={setReaderIndentMode}
              onOpenReaderSettings={openReaderSettings}
            />
          </Suspense>
        )}
        {view === 'ryuseigai-read' && !activeRyuseigaiNovel && !isLoading && (
          <div className="ryuseigai-shell"><div className="ryuseigai-panel" style={{ padding: 18, textAlign: 'center' }}>{networkFailure ? '通信に失敗しました。接続を確認してください。' : 'ここには何もない。あるいは、まだ誰も辿り着いていない。'}</div></div>
        )}
        {view === 'ryuseigai-read' && !activeRyuseigaiNovel && isLoading && (
          <DelayedNotice><div className="ryuseigai-shell"><div className="ryuseigai-panel" style={{ padding: 18, textAlign: 'center' }}>……</div></div></DelayedNotice>
        )}
        </main>

        {/* フッター（流星垓には表示しない） */}
        {view !== 'ryuseigai' && view !== 'ryuseigai-read' && (<>
        <hr className="hr-standard" />
        <footer className="site-footer">
          <div className="footer-script">Based on Anthology V1.7  Script by YASUU!!</div>
          <div style={{ fontSize: 12, marginTop: 2 }}>総アクセス数: {isSupabaseMode ? '―' : visibleNovels.reduce((acc, n) => acc + n.viewCount, 0)} hits / 稼働環境: React + {isSupabaseMode ? 'Supabase' : 'LocalStorage'}</div>
        </footer>
        </>)}

        {showHelp && (
          <dialog ref={helpDialog} className="help-backdrop" aria-label="設定 / ヘルプ" onCancel={() => setShowHelp(false)} onClick={() => setShowHelp(false)}>
            <div className="help-box" onClick={(e) => e.stopPropagation()}>
              <div className="help-head">
                <span>設定 / ヘルプ</span>
                <button type="button" className="classic-button" onClick={() => setShowHelp(false)}>閉</button>
              </div>
              <div className="help-body">
                <section className="help-settings" aria-labelledby="help-indent-settings-title">
                  <h2 id="help-indent-settings-title" className="section-title">■ 字下げ設定</h2>
                  <p>作品本文の行頭字下げを、読者ごとに切り替えられます。設定はこのブラウザに保存されます。</p>
                  <IndentModeControl
                    mode={readerIndentMode}
                    onChange={setReaderIndentMode}
                    name="settings-reader-indent-mode"
                    note="既定値は投稿者設定です。全角空白1字は整理し、二字以上の手動空白は保持します。脚注には適用しません。"
                  />
                </section>
                <p><b>■ 閲覧</b></p>
                <p>一覧からタイトルをクリックすると作品を読めます。作品内の <span className="footnote-ref-link">[1]</span> 等の番号は脚注へのリンクです。</p>
                <p>傍注の「※1」などを押すと、対応する説明を読めます。本文に <code>｜湯げ[@]</code>、末尾に <code>[@湯げ]: 説明</code> と書きます。</p>
                <p><b>■ 投稿</b></p>
                <p>「新規投稿」から作品を投稿できます。保存がオンの場合はこのブラウザに下書きが残ります。共用端末では「この端末に保存しない」を選び、必要な控えをダウンロードしてください。タイトル・本文を入力し、プレビュー確認後に送信してください。本文内の <code>｜水蒸気[^]</code> と <code>[^水蒸気]: 説明</code> で脚注を使えます。</p>
                <p><b>■ 感想・評価</b></p>
                <p>作品ページ下部から感想を投稿できます。名前は表示されます。評価は任意で、採点した場合のみポイントに算入されます（とても良い / 良い / 普通 / 良くない / 最悪）。</p>
                <p><b>■ その他</b></p>
                <p>当サイトは2005年のテキスト投稿サイト「文章アリの穴」をオマージュした再現サイトです。煽り・罵倒は覚悟の上で。</p>
                <div style={{ textAlign: 'center' }}>
                  <button type="button" className="classic-button" onClick={() => setShowHelp(false)}>閉じる</button>
                </div>
              </div>
            </div>
          </dialog>
        )}
      </div>
    </div>
    </ProtectedView>
    </>
  );
};

export default App;
