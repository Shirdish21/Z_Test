import type { Locator, Page } from 'playwright';
import type { LocatorStrategy } from './types.ts';

export class AmbiguousSelectorError extends Error {
  matchCount: number;
  selectorHint: string;

  constructor(selectorHint: string, matchCount: number) {
    super(`Ambiguous selector "${selectorHint}" matched ${matchCount} elements. Refine the locator to target a single element.`);
    this.name = 'AmbiguousSelectorError';
    this.matchCount = matchCount;
    this.selectorHint = selectorHint;
  }
}

export class ElementNotFoundError extends Error {
  selectorHint: string;

  constructor(selectorHint: string) {
    super(`Element "${selectorHint}" was not found on the page.`);
    this.name = 'ElementNotFoundError';
    this.selectorHint = selectorHint;
  }
}

const VALID_ROLES = new Set([
  'alert', 'button', 'checkbox', 'combobox', 'dialog', 'heading', 'img', 'link',
  'listbox', 'listitem', 'main', 'menu', 'menuitem', 'navigation', 'option',
  'radio', 'region', 'searchbox', 'status', 'switch', 'tab', 'tabpanel', 'textbox',
]);

function parseRoleHint(raw: string): { role: string; name?: string } | null {
  const m = raw.match(/^role=([a-z]+)(?:\[name=["']([^"']+)["']\])?$/i);
  if (!m) return null;
  const role = m[1].toLowerCase();
  if (!VALID_ROLES.has(role)) return null;
  return { role, name: m[2] };
}

function buildSingleLocator(page: Page, hint: string, strategy: LocatorStrategy): Locator | null {
  const trimmed = hint.trim();
  if (!trimmed) return null;

  if (strategy === 'role' || trimmed.startsWith('role=')) {
    const parsed = parseRoleHint(trimmed.startsWith('role=') ? trimmed : `role=${trimmed}`);
    if (parsed) {
      return page.getByRole(parsed.role as Parameters<Page['getByRole']>[0], parsed.name ? { name: parsed.name } : undefined);
    }
    return null;
  }

  if (strategy === 'label' || trimmed.startsWith('label=')) {
    const val = trimmed.startsWith('label=') ? trimmed.slice(6) : trimmed;
    return page.getByLabel(val);
  }

  if (strategy === 'placeholder' || trimmed.startsWith('placeholder=')) {
    const val = trimmed.startsWith('placeholder=') ? trimmed.slice(12) : trimmed;
    return page.getByPlaceholder(val);
  }

  if (strategy === 'test_id' || trimmed.startsWith('testid=') || trimmed.startsWith('data-testid=')) {
    const val = trimmed.replace(/^(testid|data-testid)=/, '');
    return page.getByTestId(val);
  }

  if (strategy === 'text' || trimmed.startsWith('text=')) {
    const val = trimmed.startsWith('text=') ? trimmed.slice(5) : trimmed;
    return page.getByText(val);
  }

  if (strategy === 'css' || trimmed.startsWith('css=')) {
    const val = trimmed.startsWith('css=') ? trimmed.slice(4) : trimmed;
    return page.locator(val);
  }

  return null;
}

/**
 * Resolves a locator using accessible roles/labels first, with safe fallback strategies.
 * Explicitly throws AmbiguousSelectorError when multiple elements match.
 */
export async function resolveUniqueLocator(
  page: Page,
  selectorHint: string,
  strategy: LocatorStrategy = 'auto',
  options: { allowMultiple?: boolean } = {}
): Promise<Locator> {
  const hint = selectorHint.trim();
  if (!hint) {
    throw new ElementNotFoundError('(empty selector)');
  }

  // Explicit strategy or prefixed selector syntax
  if (
    strategy !== 'auto' ||
    /^(role|label|placeholder|testid|data-testid|text|css)=/i.test(hint)
  ) {
    const loc = buildSingleLocator(page, hint, strategy);
    if (!loc) {
      throw new ElementNotFoundError(hint);
    }
    const count = await loc.count();
    if (count === 0) throw new ElementNotFoundError(hint);
    if (count > 1 && !options.allowMultiple) throw new AmbiguousSelectorError(hint, count);
    return loc;
  }

  // Auto mode: prefer accessible locators before CSS fallback
  const looksLikeCss = /^[.#\[]|^[a-z0-9_-]+[.#\[:>+~]/i.test(hint);
  const candidates: Locator[] = looksLikeCss
    ? [page.locator(hint)]
    : [
        page.getByLabel(hint),
        page.getByRole('button', { name: hint }),
        page.getByRole('link', { name: hint }),
        page.getByPlaceholder(hint),
        page.getByTestId(hint),
        page.getByText(hint),
        page.locator(hint),
      ];

  for (const loc of candidates) {
    try {
      const count = await loc.count();
      if (count === 1) return loc;
      if (count > 1) {
        if (options.allowMultiple) return loc;
        throw new AmbiguousSelectorError(hint, count);
      }
    } catch (err) {
      if (err instanceof AmbiguousSelectorError) throw err;
      // Invalid CSS syntax for fallback candidate: try next candidate
    }
  }

  throw new ElementNotFoundError(hint);
}

export async function resolveLocatorCount(
  page: Page,
  selectorHint: string,
  strategy: LocatorStrategy = 'auto'
): Promise<number> {
  const hint = selectorHint.trim();
  if (!hint) return 0;

  if (strategy !== 'auto' || /^(role|label|placeholder|testid|data-testid|text|css)=/i.test(hint)) {
    const loc = buildSingleLocator(page, hint, strategy);
    return loc ? loc.count() : 0;
  }

  const looksLikeCss = /^[.#\[]|^[a-z0-9_-]+[.#\[:>+~]/i.test(hint);
  const candidates = looksLikeCss
    ? [page.locator(hint)]
    : [page.locator(hint), page.getByText(hint)];

  for (const loc of candidates) {
    try {
      const count = await loc.count();
      if (count > 0) return count;
    } catch {
      // ignore invalid selector candidate
    }
  }
  return 0;
}
