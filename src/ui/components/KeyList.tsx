/* eslint-disable react-hooks/exhaustive-deps */
import { Prec } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { StarIcon, TrashIcon, XMarkIcon } from "@heroicons/react/24/outline";
import { StarIcon as StarIconSolid } from "@heroicons/react/24/solid";
import { isTauri } from "@tauri-apps/api/core";
import CodeMirror from "@uiw/react-codemirror";
import {
  KeyboardEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState
} from "react";
import { Trans, useTranslation } from "react-i18next";
import { useLocation } from "react-router-dom";

import { useConnections } from "../hooks/useConnections";
import { useModal } from "../hooks/useModal";
import { useStorage } from "../hooks/useStorage";
import { getConnectionIdentity } from "../utils/connectionIdentity";
import { editorTheme } from "../utils/editor";
import { formatBytes } from "../utils/formatBytes";
import { formatDuration } from "../utils/formatDuration";
import { queryLanguage } from "../utils/queryLanguage";
import KeyDetails from "./KeyDetails";
import { parseKeyQuery } from "@/api/utils/keyQuery";
import { DEFAULT_KEY_QUERY } from "@/ui/constants/keyQuery";

const MAX_ITEMS = 50;
/** Where the Rust client stops listing. */
const MAX_LISTED_KEYS = 500_000;
const MAX_HISTORY_ITEMS = 10;
const STORAGE_SAVED_QUERIES = "SAVED_QUERIES";
const STORAGE_QUERY_HISTORY = "QUERY_HISTORY";
const SAVED_QUERIES_GLOBAL_KEY = "global";

type SavedQuery = {
  id: string;
  name: string;
  query: string;
  createdAt: string;
  updatedAt?: string;
  pinnedEnvironments?: string[];
};

type QueryHistoryEntry = {
  query: string;
  usedAt: string;
};

const normalizeQuery = (value: string) => {
  const trimmed = value.trim();
  return trimmed ? trimmed : DEFAULT_KEY_QUERY;
};

const getQueryErrorMessage = (value: string) => {
  const trimmed = value.trim();
  if (!trimmed) {
    return "";
  }
  const parsed = parseKeyQuery(trimmed);
  return "error" in parsed ? parsed.error : "";
};

const buildId = () => {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
};

const encodeStorageKey = (value: string) => {
  if (!value) return value;
  const hasSpecialChars = /[^A-Za-z0-9_-]/.test(value);
  if (!hasSpecialChars) return value;
  if (typeof btoa !== "function") {
    return value;
  }
  const base64 = btoa(unescape(encodeURIComponent(value)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
  return `b64:${base64}`;
};

const KeyList = () => {
  const {
    keys,
    handleLoadKeys,
    currentConnection,
    lastQueryMetrics,
    totalKeyCount
  } = useConnections();

  const { openCreateModal, openQueryGuideModal, showAlert, showConfirm } =
    useModal();
  const { getKey, setKey, storageVersion } = useStorage();
  const { t, i18n } = useTranslation();
  const location = useLocation();

  const [queryInput, setQueryInput] = useState(
    lastQueryMetrics?.query ?? DEFAULT_KEY_QUERY
  );
  const [activeQuery, setActiveQuery] = useState(queryInput);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [autoUpdate, setAutoUpdate] = useState(false);
  const [showDisclaimer, setShowDisclaimer] = useState(false);
  const [showSyntaxError, setShowSyntaxError] = useState(false);
  const [savedQueriesByEnv, setSavedQueriesByEnv] = useState<
    Record<string, SavedQuery[]>
  >({});
  const [queryHistory, setQueryHistory] = useState<
    Record<string, QueryHistoryEntry[]>
  >({});
  const [saveFormOpen, setSaveFormOpen] = useState(false);
  const [saveName, setSaveName] = useState("");
  const [saveError, setSaveError] = useState("");

  const queryError = useMemo(
    () => getQueryErrorMessage(queryInput),
    [queryInput]
  );
  const showErrorMessage = showSyntaxError && !!queryError;
  const environmentKey = useMemo(() => {
    if (!currentConnection.host) return "";
    return getConnectionIdentity(currentConnection);
  }, [currentConnection]);
  const environmentStorageKey = useMemo(
    () => encodeStorageKey(environmentKey),
    [environmentKey]
  );

  const savedQueries = useMemo(() => {
    if (!environmentStorageKey) {
      return savedQueriesByEnv[SAVED_QUERIES_GLOBAL_KEY] ?? [];
    }
    return (
      savedQueriesByEnv[environmentStorageKey] ??
      savedQueriesByEnv[environmentKey] ??
      []
    );
  }, [environmentStorageKey, environmentKey, savedQueriesByEnv]);

  const sortedSavedQueries = useMemo(() => {
    const envKey = environmentKey;
    return [...savedQueries].sort((left, right) => {
      const leftPinned = !!envKey && left.pinnedEnvironments?.includes(envKey);
      const rightPinned =
        !!envKey && right.pinnedEnvironments?.includes(envKey);
      if (leftPinned !== rightPinned) {
        return leftPinned ? -1 : 1;
      }
      return left.name.localeCompare(right.name, undefined, {
        sensitivity: "base"
      });
    });
  }, [savedQueries, environmentKey]);

  const recentQueries = useMemo(() => {
    if (!environmentStorageKey) return [];
    return (
      queryHistory[environmentStorageKey] ?? queryHistory[environmentKey] ?? []
    );
  }, [environmentStorageKey, environmentKey, queryHistory]);

  useEffect(() => {
    const normalizeSavedList = (value: unknown) => {
      if (!Array.isArray(value)) return [];
      return value
        .map((item) => {
          if (!item || typeof item !== "object") return null;
          const record = item as Partial<SavedQuery>;
          const name = typeof record.name === "string" ? record.name : "";
          const query =
            typeof record.query === "string" ? record.query : DEFAULT_KEY_QUERY;
          if (!name.trim()) return null;
          return {
            id:
              typeof record.id === "string" && record.id.trim().length > 0
                ? record.id
                : buildId(),
            name: name.trim(),
            query,
            createdAt:
              typeof record.createdAt === "string"
                ? record.createdAt
                : new Date().toISOString(),
            updatedAt:
              typeof record.updatedAt === "string"
                ? record.updatedAt
                : undefined,
            pinnedEnvironments: Array.isArray(record.pinnedEnvironments)
              ? record.pinnedEnvironments.filter(
                  (env): env is string => typeof env === "string"
                )
              : []
          } satisfies SavedQuery;
        })
        .filter((item): item is SavedQuery => item !== null);
    };

    const load = async () => {
      const [storedSaved, storedHistory] = await Promise.all([
        getKey(STORAGE_SAVED_QUERIES),
        getKey(STORAGE_QUERY_HISTORY)
      ]);
      const savedValue = storedSaved?.value;
      const historyValue = storedHistory?.value;

      let normalizedSavedByEnv: Record<string, SavedQuery[]> = {};
      let shouldPersistSavedQueries = false;
      if (Array.isArray(savedValue)) {
        const normalizedSaved = normalizeSavedList(savedValue);
        if (normalizedSaved.length > 0) {
          const targetKey = environmentStorageKey || SAVED_QUERIES_GLOBAL_KEY;
          normalizedSavedByEnv = { [targetKey]: normalizedSaved };
          shouldPersistSavedQueries = true;
        }
      } else if (savedValue && typeof savedValue === "object") {
        Object.entries(savedValue as Record<string, unknown>).forEach(
          ([key, entries]) => {
            const normalized = normalizeSavedList(entries);
            if (normalized.length > 0) {
              normalizedSavedByEnv[key] = normalized;
            }
          }
        );
      }

      const normalizedHistory: Record<string, QueryHistoryEntry[]> = {};
      if (historyValue && typeof historyValue === "object") {
        Object.entries(historyValue as Record<string, unknown>).forEach(
          ([key, entries]) => {
            if (!Array.isArray(entries)) return;
            const normalizedEntries = entries
              .map((entry) => {
                if (!entry || typeof entry !== "object") return null;
                const record = entry as Partial<QueryHistoryEntry>;
                if (typeof record.query !== "string") return null;
                return {
                  query: record.query,
                  usedAt:
                    typeof record.usedAt === "string"
                      ? record.usedAt
                      : new Date().toISOString()
                } satisfies QueryHistoryEntry;
              })
              .filter((entry): entry is QueryHistoryEntry => entry !== null)
              .filter((entry) => entry.query.trim().length > 0)
              .slice(0, MAX_HISTORY_ITEMS);
            if (normalizedEntries.length > 0) {
              normalizedHistory[key] = normalizedEntries;
            }
          }
        );
      }

      setSavedQueriesByEnv(normalizedSavedByEnv);
      if (shouldPersistSavedQueries) {
        void setKey(STORAGE_SAVED_QUERIES, normalizedSavedByEnv);
      }
      setQueryHistory(normalizedHistory);
    };

    load();
  }, [environmentStorageKey, getKey, storageVersion]);

  useEffect(() => {
    const show = !!(currentConnection.username && currentConnection.password);
    setShowDisclaimer(show);
  }, [currentConnection.password, currentConnection.username]);

  useEffect(() => {
    setShowSyntaxError(false);
  }, [queryInput]);

  const lastLoadParams = useRef<string>("");
  const lastConnectionIdRef = useRef<string>("");
  const skipNextLoadRef = useRef(true);
  const debounceRef = useRef<NodeJS.Timeout | null>(null);
  const buildLoadKey = (query: string) =>
    `${currentConnection.id}|${normalizeQuery(query)}|${MAX_ITEMS}`;

  const persistSavedQueries = useCallback(
    async (next: SavedQuery[], notify = false) => {
      const targetKey = environmentStorageKey || SAVED_QUERIES_GLOBAL_KEY;
      let updatedState: Record<string, SavedQuery[]> | undefined;
      setSavedQueriesByEnv((prev) => {
        updatedState = { ...prev, [targetKey]: next };
        return updatedState;
      });
      const ok = await setKey(
        STORAGE_SAVED_QUERIES,
        updatedState ?? { ...savedQueriesByEnv, [targetKey]: next }
      );
      if (!ok && notify) {
        showAlert(t("savedQueries.errors.saveFailed"), "error");
      }
      return ok;
    },
    [environmentStorageKey, savedQueriesByEnv, setKey, showAlert, t]
  );

  const addToHistory = useCallback(
    (query: string) => {
      if (!environmentStorageKey) return;
      const normalizedQuery = normalizeQuery(query);
      setQueryHistory((prev) => {
        const currentHistory = prev[environmentStorageKey] ?? [];
        const filtered = currentHistory.filter(
          (entry) => entry.query !== normalizedQuery
        );
        const nextEntries = [
          { query: normalizedQuery, usedAt: new Date().toISOString() },
          ...filtered
        ].slice(0, MAX_HISTORY_ITEMS);
        const next = { ...prev, [environmentStorageKey]: nextEntries };
        void setKey(STORAGE_QUERY_HISTORY, next);
        return next;
      });
    },
    [environmentStorageKey, setKey]
  );

  const handleSearch = useCallback(
    async (overrideQuery?: string) => {
      const rawQuery =
        typeof overrideQuery === "string" ? overrideQuery : queryInput;
      const error = getQueryErrorMessage(rawQuery);
      if (error) {
        setShowSyntaxError(true);
        if (overrideQuery !== undefined) {
          setQueryInput(rawQuery);
        }
        return;
      }
      setShowSyntaxError(false);
      const normalizedQuery = normalizeQuery(rawQuery);
      if (!rawQuery.trim()) {
        setQueryInput(normalizedQuery);
      } else if (overrideQuery !== undefined && rawQuery !== queryInput) {
        setQueryInput(rawQuery);
      }
      if (!currentConnection.id) {
        setActiveQuery(normalizedQuery);
        return;
      }
      const ok = await handleLoadKeys(true, normalizedQuery, MAX_ITEMS, {
        force: true
      });
      if (ok) {
        lastLoadParams.current = buildLoadKey(normalizedQuery);
        setActiveQuery(normalizedQuery);
        addToHistory(normalizedQuery);
      }
    },
    [addToHistory, currentConnection.id, handleLoadKeys, queryInput]
  );

  const handleSaveQuery = useCallback(async () => {
    const trimmedName = saveName.trim();
    if (!trimmedName) {
      setSaveError(t("savedQueries.errors.nameRequired"));
      return;
    }
    const error = getQueryErrorMessage(queryInput);
    if (error) {
      setSaveError(t("savedQueries.errors.invalidQuery"));
      setShowSyntaxError(true);
      return;
    }
    const normalizedQuery = normalizeQuery(queryInput);
    const now = new Date().toISOString();
    const existingIndex = savedQueries.findIndex(
      (item) => item.name.toLowerCase() === trimmedName.toLowerCase()
    );
    const next = [...savedQueries];
    if (existingIndex >= 0) {
      const existing = savedQueries[existingIndex];
      next[existingIndex] = {
        ...existing,
        name: trimmedName,
        query: normalizedQuery,
        updatedAt: now
      };
    } else {
      next.unshift({
        id: buildId(),
        name: trimmedName,
        query: normalizedQuery,
        createdAt: now,
        pinnedEnvironments: []
      });
    }
    const ok = await persistSavedQueries(next, true);
    if (ok) {
      setSaveFormOpen(false);
      setSaveName("");
      setSaveError("");
    }
  }, [persistSavedQueries, queryInput, saveName, savedQueries, t]);

  const handleTogglePin = useCallback(
    (item: SavedQuery) => {
      if (!environmentKey) return;
      const pinned = new Set(item.pinnedEnvironments ?? []);
      if (pinned.has(environmentKey)) {
        pinned.delete(environmentKey);
      } else {
        pinned.add(environmentKey);
      }
      const next = savedQueries.map((saved) =>
        saved.id === item.id
          ? { ...saved, pinnedEnvironments: Array.from(pinned) }
          : saved
      );
      void persistSavedQueries(next);
    },
    [environmentKey, persistSavedQueries, savedQueries]
  );

  const handleDeleteSavedQuery = useCallback(
    (item: SavedQuery) => {
      showConfirm({
        title: t("savedQueries.deleteTitle"),
        message: t("savedQueries.deleteMessage", { name: item.name }),
        confirmLabel: t("savedQueries.deleteConfirm"),
        cancelLabel: t("common.cancel"),
        onConfirm: async () => {
          const next = savedQueries.filter((saved) => saved.id !== item.id);
          await persistSavedQueries(next, true);
        }
      });
    },
    [persistSavedQueries, savedQueries, showConfirm, t]
  );

  const handleClearHistory = useCallback(() => {
    if (!environmentStorageKey) return;
    setQueryHistory((prev) => {
      const next = { ...prev };
      delete next[environmentStorageKey];
      if (environmentKey) {
        delete next[environmentKey];
      }
      void setKey(STORAGE_QUERY_HISTORY, next);
      return next;
    });
  }, [environmentKey, environmentStorageKey, setKey]);

  const queryExtensions = useMemo(() => {
    const run = () => {
      void handleSearch();
      return true;
    };
    return [
      ...editorTheme,
      queryLanguage,
      EditorView.lineWrapping,
      // The editor has its own Ctrl Enter, which adds a line.
      Prec.highest(
        keymap.of([
          { key: "Ctrl-Enter", run },
          { key: "Cmd-Enter", run }
        ])
      )
    ];
  }, [handleSearch]);

  useEffect(() => {
    const query = (location.state as { query?: string } | null)?.query;
    if (query) void handleSearch(query);
  }, [location.key]);

  useEffect(() => {
    setSelectedKey(null);
  }, [currentConnection.id]);

  useEffect(() => {
    let interval: NodeJS.Timeout;
    if (autoUpdate) {
      interval = setInterval(() => {
        handleLoadKeys(false, normalizeQuery(activeQuery), MAX_ITEMS);
      }, 5000);
    }
    return () => {
      if (interval) clearInterval(interval);
    };
    // handleLoadKeys identity is stable enough; omit from deps to prevent loops
  }, [autoUpdate, activeQuery]);

  useEffect(() => {
    if (debounceRef.current) {
      clearTimeout(debounceRef.current);
    }

    if (lastConnectionIdRef.current !== currentConnection.id) {
      lastConnectionIdRef.current = currentConnection.id;
      skipNextLoadRef.current = true;
      lastLoadParams.current = "";
    }

    if (!currentConnection.id) {
      lastLoadParams.current = "";
      return;
    }

    debounceRef.current = setTimeout(() => {
      const resolvedQuery = normalizeQuery(activeQuery);
      const currentKey = buildLoadKey(resolvedQuery);
      if (lastLoadParams.current === currentKey) return;
      lastLoadParams.current = currentKey;

      const showLoading =
        resolvedQuery.trim() === "" && !skipNextLoadRef.current;
      skipNextLoadRef.current = false;
      handleLoadKeys(showLoading, resolvedQuery, MAX_ITEMS);
    }, 300);

    return () => {
      if (debounceRef.current) {
        clearTimeout(debounceRef.current);
      }
    };
  }, [activeQuery, currentConnection.id]);

  const selectedItem = keys.find((item) => item.key === selectedKey);
  const count = new Intl.NumberFormat(i18n.language);
  const formatTtl = (seconds?: number) => {
    if (seconds) return formatDuration(seconds, i18n.language);
    // With authentication the server does not tell when a key expires.
    return currentConnection.username ? "—" : t("keyList.noExpiration");
  };

  const closeMenu = (element: Element) =>
    element.closest("details")?.removeAttribute("open");

  const moveSelection = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    const row = (event.target as Element).closest("tr");
    const next =
      event.key === "ArrowDown"
        ? row?.nextElementSibling
        : row?.previousElementSibling;
    const button = next?.querySelector("button");
    button?.focus();
    button?.click();
  };

  return (
    <>
      <section className="flex min-w-0 flex-1 flex-col">
        <div className="flex flex-col gap-2 border-b border-line p-3">
          <div className="flex items-start gap-2">
            <CodeMirror
              value={queryInput}
              onChange={setQueryInput}
              theme="none"
              extensions={queryExtensions}
              placeholder={t("keyList.searchPlaceholder")}
              aria-label={t("keyList.searchPlaceholder")}
              maxHeight="120px"
              basicSetup={{
                lineNumbers: false,
                foldGutter: false,
                highlightActiveLine: false,
                highlightSelectionMatches: false
              }}
              className={`min-w-0 flex-1 overflow-hidden rounded-md border bg-panel ${showErrorMessage ? "border-danger" : "border-focus"}`}
            />
            <button
              type="button"
              onClick={() => void handleSearch()}
              className="btn btn-primary h-[38px]"
            >
              {t("keyList.searchButton")}
              <kbd className="font-sans font-normal opacity-80">Ctrl ↵</kbd>
            </button>
            <button
              type="button"
              onClick={openCreateModal}
              className="btn h-[38px]"
            >
              + {t("keyList.create")}
            </button>
          </div>

          {showErrorMessage ? (
            <p role="alert" className="text-danger">
              {t("keyList.searchSyntaxError", { error: queryError })}
            </p>
          ) : null}

          <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
            {sortedSavedQueries.length > 0 ? (
              <span>{t("savedQueries.savedTitle")}:</span>
            ) : null}
            {sortedSavedQueries.map((item) => {
              const isPinned =
                !!environmentKey &&
                item.pinnedEnvironments?.includes(environmentKey);
              const pinLabel = t(
                isPinned ? "savedQueries.unpin" : "savedQueries.pin"
              );
              return (
                <span
                  key={item.id}
                  className="group flex items-center gap-1 rounded border border-edge px-1.5 py-0.5 text-soft"
                >
                  <button
                    type="button"
                    onClick={() => handleTogglePin(item)}
                    aria-label={`${pinLabel}: ${item.name}`}
                    aria-pressed={isPinned}
                    title={pinLabel}
                    className="hover:text-fg"
                  >
                    {isPinned ? (
                      <StarIconSolid className="h-3 w-3" />
                    ) : (
                      <StarIcon className="h-3 w-3" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleSearch(item.query)}
                    title={item.query}
                    className="max-w-40 truncate hover:text-fg"
                  >
                    {item.name}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteSavedQuery(item)}
                    aria-label={`${t("common.delete")}: ${item.name}`}
                    title={t("common.delete")}
                    className="hidden group-focus-within:block group-hover:block hover:text-danger"
                  >
                    <TrashIcon className="h-3 w-3" />
                  </button>
                </span>
              );
            })}

            {saveFormOpen ? (
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  void handleSaveQuery();
                }}
                className="flex items-center gap-2"
              >
                <input
                  type="text"
                  autoFocus
                  value={saveName}
                  onChange={(event) => {
                    setSaveName(event.target.value);
                    setSaveError("");
                  }}
                  aria-label={t("savedQueries.namePlaceholder")}
                  placeholder={t("savedQueries.namePlaceholder")}
                  className="input !h-6 !w-44"
                />
                <button type="submit" className="link">
                  {t("common.save")}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSaveFormOpen(false);
                    setSaveName("");
                    setSaveError("");
                  }}
                  className="hover:text-fg"
                >
                  {t("common.cancel")}
                </button>
              </form>
            ) : (
              <button
                type="button"
                onClick={() => setSaveFormOpen(true)}
                className="hover:text-fg"
              >
                + {t("savedQueries.saveButton")}
              </button>
            )}

            <details
              className="relative ml-2"
              onBlur={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget)) {
                  closeMenu(event.currentTarget);
                }
              }}
              onKeyDown={(event) => {
                if (event.key === "Escape") closeMenu(event.currentTarget);
              }}
            >
              <summary className="list-none hover:text-fg [&::-webkit-details-marker]:hidden">
                {t("savedQueries.recentTitle")} ▾
              </summary>
              {/* Focusable so that a click inside does not count as leaving. */}
              <div
                tabIndex={-1}
                className="absolute left-0 z-20 mt-1 flex max-h-72 w-96 flex-col overflow-y-auto rounded-md border border-edge bg-dialog p-1 shadow-lg outline-none"
              >
                {recentQueries.map((entry) => (
                  <button
                    type="button"
                    key={entry.query}
                    onClick={(event) => {
                      closeMenu(event.currentTarget);
                      void handleSearch(entry.query);
                    }}
                    title={entry.query}
                    className="shrink-0 truncate rounded px-2 py-1.5 text-left font-mono text-soft hover:bg-selected hover:text-fg"
                  >
                    {entry.query}
                  </button>
                ))}
                {recentQueries.length > 0 ? (
                  <button
                    type="button"
                    onClick={(event) => {
                      closeMenu(event.currentTarget);
                      handleClearHistory();
                    }}
                    className="link mt-1 shrink-0 border-t border-line px-2 py-1.5 text-left"
                  >
                    {t("savedQueries.clearHistory")}
                  </button>
                ) : (
                  <p className="px-2 py-1.5">{t("savedQueries.emptyRecent")}</p>
                )}
              </div>
            </details>

            <button
              type="button"
              onClick={openQueryGuideModal}
              className="ml-auto hover:text-fg"
            >
              {t("queryGuide.buttonLabel")} ?
            </button>
          </div>
          {saveError ? (
            <p role="alert" className="text-xs text-danger">
              {saveError}
            </p>
          ) : null}
        </div>

        {showDisclaimer ? (
          <div className="flex items-start gap-3 border-b border-line px-3 py-2 text-xs text-warn">
            <p className="flex-1">
              <Trans
                i18nKey="keyList.authWarning"
                components={{ strong: <strong /> }}
              />
            </p>
            <button
              type="button"
              onClick={() => setShowDisclaimer(false)}
              aria-label={t("common.close")}
            >
              <XMarkIcon className="h-4 w-4" />
            </button>
          </div>
        ) : null}

        <div className="min-h-0 flex-1 overflow-auto">
          {keys.length > 0 ? (
            <table className="table-dense table-fixed text-left">
              <thead>
                <tr>
                  <th scope="col">{t("keyList.columns.key")}</th>
                  <th scope="col">{t("keyList.columns.value")}</th>
                  <th scope="col" className="w-[116px]">
                    TTL
                  </th>
                  <th scope="col" className="w-[96px] !text-right">
                    {t("keyList.columns.size")}
                  </th>
                </tr>
              </thead>
              <tbody className="font-mono text-xs" onKeyDown={moveSelection}>
                {keys.map((item) => (
                  <tr
                    key={item.key}
                    onClick={() => setSelectedKey(item.key)}
                    className={`cursor-pointer ${item.key === selectedKey ? "bg-selected" : "hover:bg-panel"}`}
                  >
                    <td>
                      <button
                        type="button"
                        aria-pressed={item.key === selectedKey}
                        title={item.key}
                        className="block w-full truncate text-left"
                      >
                        {item.key}
                      </button>
                    </td>
                    <td className="truncate text-muted">
                      {/* The row only shows the start; a value can have 1 MB. */}
                      {item.value.slice(0, 200)}
                    </td>
                    <td
                      className="truncate text-soft"
                      title={
                        item.timeUntilExpiration
                          ? `${item.timeUntilExpiration} s`
                          : undefined
                      }
                    >
                      {formatTtl(item.timeUntilExpiration)}
                    </td>
                    <td
                      className="truncate text-right text-soft"
                      title={`${item.size} B`}
                    >
                      {formatBytes(item.size)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : lastQueryMetrics ? (
            <div className="flex h-full flex-col items-center justify-center gap-3 p-7 text-center">
              <h2 className="text-base font-semibold">{t("dump.empty")}</h2>
              {totalKeyCount ? (
                <>
                  <p className="text-muted">{t("keyList.noResults")}</p>
                  <button
                    type="button"
                    onClick={() => void handleSearch(DEFAULT_KEY_QUERY)}
                    className="btn"
                  >
                    {t("keyList.clearQuery")}
                  </button>
                </>
              ) : null}
            </div>
          ) : null}
        </div>

        <div className="flex shrink-0 flex-wrap gap-x-5 border-t border-line bg-panel px-3 py-[7px] text-xs text-muted">
          {lastQueryMetrics ? (
            <span>
              {t("keyList.searchResults", {
                count: keys.length
              })}{" "}
              ·{" "}
              {t("keyList.searchDuration", {
                duration: count.format(lastQueryMetrics.durationMs)
              })}
            </span>
          ) : null}
          {totalKeyCount !== undefined ? (
            <span>
              {t("keyList.title")}: {count.format(totalKeyCount)}
            </span>
          ) : null}
          {isTauri() && (totalKeyCount ?? 0) >= MAX_LISTED_KEYS ? (
            <span className="text-warn">
              {t("keyList.truncated", { limit: count.format(MAX_LISTED_KEYS) })}
            </span>
          ) : null}
          <button
            type="button"
            aria-pressed={autoUpdate}
            onClick={() => setAutoUpdate(!autoUpdate)}
            className={`ml-auto hover:text-fg ${autoUpdate ? "text-ok" : ""}`}
          >
            ↻ {t("keyList.autoRefresh")}:{" "}
            {t(autoUpdate ? "keyList.on" : "keyList.off")}
          </button>
        </div>
      </section>

      {selectedItem ? (
        <KeyDetails
          item={selectedItem}
          ttl={formatTtl(selectedItem.timeUntilExpiration)}
          onClose={() => setSelectedKey(null)}
        />
      ) : null}
    </>
  );
};

export default KeyList;
