import { useEffect, useState } from "react";
import { comparisonContent } from "./comparison";
import { InstallCommand } from "./components/InstallCommand";
import { Documentation } from "./components/Documentation";
import { PiComparison } from "./components/PiComparison";
import { ProductStage } from "./components/ProductStage";
import { siteContent, type Locale } from "./content";
import { docContent, resolveDocId } from "./docs-content";
import {
  persistLocale,
  persistTheme,
  readInitialLocale,
  readInitialTheme,
  type Theme,
} from "./locale";

const githubUrl = "https://github.com/brandonxiang/pi-workspace";
const npmUrl = "https://www.npmjs.com/package/pi-workspace";

function PiMark() {
  return (
    <span className="brand-mark" aria-hidden="true">
      π
    </span>
  );
}

const themeLabel = { light: "☾", dark: "☀" } as const;

export function Website() {
  const [locale, setLocale] = useState<Locale>(readInitialLocale);
  const [theme, setTheme] = useState<Theme>(readInitialTheme);
  const [hash, setHash] = useState(() => window.location.hash);
  const isComparison = hash === "#compare";
  const docId = resolveDocId(hash);
  const content = siteContent[locale];
  const comparison = comparisonContent[locale];
  const doc = docId ? docContent[locale].pages.find((page) => page.id === docId) : undefined;
  const title = doc
    ? `${doc.nav} — pi-workspace`
    : isComparison
      ? `${comparison.title} — pi-workspace`
      : content.meta.title;
  const description =
    doc?.summary ?? (isComparison ? comparison.description : content.meta.description);

  useEffect(() => {
    function selectPage() {
      setHash(window.location.hash);
    }

    window.addEventListener("hashchange", selectPage);
    return () => window.removeEventListener("hashchange", selectPage);
  }, []);

  useEffect(() => {
    const anchor = docId
      ? document.getElementById("documentation")
      : document.getElementById(window.location.hash.slice(1));
    (anchor ?? document.getElementById("top"))?.scrollIntoView?.({ behavior: "instant" });
  }, [docId, isComparison]);

  useEffect(() => {
    document.documentElement.lang = locale === "zh" ? "zh-CN" : "en";
    document.title = title;
    document.querySelector('meta[name="description"]')?.setAttribute("content", description);
  }, [description, locale, title]);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute("content", theme === "dark" ? "#0f0f0f" : "#f6f5f4");
  }, [theme]);

  function toggleTheme() {
    setTheme((prev) => {
      const next: Theme = prev === "light" ? "dark" : "light";
      try {
        persistTheme(localStorage, next);
      } catch {
        // preference still changes for this visit
      }
      return next;
    });
  }

  function selectLocale(nextLocale: Locale) {
    setLocale(nextLocale);
    try {
      persistLocale(localStorage, nextLocale);
    } catch {
      // The locale still changes for this visit when storage is unavailable.
    }
  }

  return (
    <div className="site-shell">
      <header className="site-header">
        <a className="brand" href="#top" aria-label="pi-workspace home">
          <PiMark />
          <span>pi-workspace</span>
        </a>
        <nav className="site-nav" aria-label="Primary navigation">
          <a
            className="page-tab"
            href="#top"
            aria-current={!isComparison && !docId ? "page" : undefined}
          >
            {content.navigation.overview}
          </a>
          <a className="page-tab" href="#compare" aria-current={isComparison ? "page" : undefined}>
            {content.navigation.comparison}
          </a>
          <a className="page-tab" href="#docs" aria-current={docId ? "page" : undefined}>
            {locale === "zh" ? "文档" : "Docs"}
          </a>
          <a href="#features">{content.navigation.features}</a>
          <a href="#workflow">{content.navigation.workflow}</a>
          <a href="#open-source">{content.navigation.openSource}</a>
        </nav>
        <div className="header-actions">
          <div className="language-control" aria-label={content.navigation.language}>
            <button
              type="button"
              data-locale="en"
              aria-pressed={locale === "en"}
              onClick={() => selectLocale("en")}
            >
              EN
            </button>
            <span aria-hidden="true">/</span>
            <button
              type="button"
              data-locale="zh"
              aria-pressed={locale === "zh"}
              onClick={() => selectLocale("zh")}
            >
              中文
            </button>
          </div>
          <button
            type="button"
            className="theme-toggle"
            aria-label={`Switch to ${theme === "light" ? "dark" : "light"} mode`}
            onClick={toggleTheme}
          >
            {themeLabel[theme]}
          </button>
          <a className="github-link" href={githubUrl} target="_blank" rel="noreferrer">
            {content.navigation.github} <span aria-hidden="true">↗</span>
          </a>
        </div>
      </header>

      {isComparison && <PiComparison locale={locale} />}
      {docId && <Documentation locale={locale} pageId={docId} />}
      <main id="top" hidden={isComparison || Boolean(docId)}>
        <section className="hero-section" aria-labelledby="hero-title">
          <div className="hero-grid">
            <div className="hero-copy">
              <p className="eyebrow">
                <span aria-hidden="true">●</span> {content.hero.eyebrow}
              </p>
              <h1 id="hero-title">{content.hero.title}</h1>
              <p className="hero-description">{content.hero.description}</p>
              <div className="hero-doc-links">
                <a href="#docs/start">
                  {locale === "zh" ? "阅读文档" : "Read the docs"} <span aria-hidden="true">↗</span>
                </a>
                <a href="#docs/tui">
                  TUI <span aria-hidden="true">↗</span>
                </a>
                <a href="#docs/web">
                  Web UI <span aria-hidden="true">↗</span>
                </a>
              </div>
              <InstallCommand
                command={content.install.command}
                altCommand={content.install.altCommand}
                altLabel={content.install.altLabel}
                copyLabel={content.install.copy}
                copiedLabel={content.install.copied}
                failedLabel={content.install.copyFailed}
              />
              <div className="hero-meta">
                <span>{content.hero.compatibility}</span>
                <a href={githubUrl} target="_blank" rel="noreferrer">
                  {content.hero.viewGithub} <span aria-hidden="true">↗</span>
                </a>
              </div>
            </div>
            <ProductStage content={content.product} />
          </div>
        </section>

        <section className="capabilities-section" id="features" aria-labelledby="features-title">
          <div className="section-intro">
            <p className="eyebrow">{content.capabilitiesIntro.eyebrow}</p>
            <h2 id="features-title">{content.capabilitiesIntro.title}</h2>
            <p>{content.capabilitiesIntro.description}</p>
          </div>
          <div className="capability-list">
            {content.capabilities.map((capability) => (
              <article className="capability" data-capability={capability.key} key={capability.key}>
                <div
                  className={`capability-icon capability-icon-${capability.key}`}
                  aria-hidden="true"
                >
                  {capability.key === "sessions" ? "↳" : capability.key === "dialogue" ? "π" : ">_"}
                </div>
                <div>
                  <h3>{capability.title}</h3>
                  <p>{capability.description}</p>
                  <small>{capability.detail}</small>
                </div>
              </article>
            ))}
          </div>
        </section>

        <section className="workflow-section" id="workflow" aria-labelledby="workflow-title">
          <div className="section-intro workflow-intro">
            <p className="eyebrow">{content.workflow.eyebrow}</p>
            <h2 id="workflow-title">{content.workflow.title}</h2>
            <p>{content.workflow.description}</p>
          </div>
          <div className="workflow-path">
            <article>
              <span className="workflow-symbol" aria-hidden="true">
                ⌂
              </span>
              <h3>{content.workflow.sourceTitle}</h3>
              <p>{content.workflow.sourceDetail}</p>
            </article>
            <span className="workflow-connector" aria-hidden="true">
              →
            </span>
            <article className="workflow-focus">
              <PiMark />
              <h3>{content.workflow.bridgeTitle}</h3>
              <p>{content.workflow.bridgeDetail}</p>
            </article>
            <span className="workflow-connector" aria-hidden="true">
              →
            </span>
            <article>
              <span className="workflow-symbol" aria-hidden="true">
                ◎
              </span>
              <h3>{content.workflow.resultTitle}</h3>
              <p>{content.workflow.resultDetail}</p>
            </article>
          </div>
        </section>

        <section className="trust-section" id="open-source" aria-labelledby="trust-title">
          <div className="trust-heading">
            <p className="eyebrow">{content.trust.eyebrow}</p>
            <h2 id="trust-title">{content.trust.title}</h2>
            <p>{content.trust.description}</p>
          </div>
          <div className="trust-points">
            <article>
              <span aria-hidden="true">01</span>
              <h3>{content.trust.localTitle}</h3>
              <p>{content.trust.localDetail}</p>
            </article>
            <article>
              <span aria-hidden="true">02</span>
              <h3>{content.trust.credentialsTitle}</h3>
              <p>{content.trust.credentialsDetail}</p>
            </article>
            <article>
              <span aria-hidden="true">03</span>
              <h3>{content.trust.safeTitle}</h3>
              <p>{content.trust.safeDetail}</p>
            </article>
          </div>
        </section>

        <section className="install-section" aria-labelledby="install-title">
          <div>
            <p className="eyebrow">pi-workspace / npm</p>
            <h2 id="install-title">{content.install.title}</h2>
            <p>{content.install.description}</p>
          </div>
          <InstallCommand
            command={content.install.command}
            altCommand={content.install.altCommand}
            altLabel={content.install.altLabel}
            copyLabel={content.install.copy}
            copiedLabel={content.install.copied}
            failedLabel={content.install.copyFailed}
          />
        </section>
      </main>

      <footer className="site-footer">
        <div className="footer-brand">
          <a className="brand" href="#top">
            <PiMark />
            <span>pi-workspace</span>
          </a>
          <p>{content.footer.tagline}</p>
        </div>
        <div className="footer-links">
          <a href={githubUrl} target="_blank" rel="noreferrer">
            {content.footer.github} ↗
          </a>
          <a href={npmUrl} target="_blank" rel="noreferrer">
            {content.footer.npm} ↗
          </a>
        </div>
        <p className="attribution">{content.footer.attribution}</p>
      </footer>
    </div>
  );
}
