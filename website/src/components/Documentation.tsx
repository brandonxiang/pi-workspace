import { useState } from "react";
import type { Locale } from "../content";
import { docContent, type DocId } from "../docs-content";

function CopyableCode({ code, locale }: { code: string; locale: Locale }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");

  async function copy() {
    try {
      await navigator.clipboard.writeText(code);
      setState("copied");
    } catch {
      setState("failed");
    }
  }

  const label =
    state === "copied"
      ? locale === "zh"
        ? "已复制"
        : "Copied"
      : state === "failed"
        ? locale === "zh"
          ? "请手动复制"
          : "Copy manually"
        : locale === "zh"
          ? "复制"
          : "Copy";

  return (
    <div className="docs-code">
      <div className="docs-code-top">
        <span>TERMINAL</span>
        <button type="button" onClick={copy} aria-live="polite">
          {label}
        </button>
      </div>
      <pre>
        <code>{code}</code>
      </pre>
    </div>
  );
}

export function Documentation({ locale, pageId }: { locale: Locale; pageId: DocId }) {
  const content = docContent[locale];
  const pageIndex = content.pages.findIndex((page) => page.id === pageId);
  const page = content.pages[pageIndex]!;
  const next = content.pages[pageIndex + 1];

  return (
    <main className="docs-page" id="documentation">
      <div className="docs-layout">
        <aside className="docs-sidebar">
          <p className="docs-sidebar-label">{content.label}</p>
          <nav aria-label={content.title}>
            {content.pages.map((item) => (
              <a
                key={item.id}
                href={`#docs/${item.id}`}
                aria-current={item.id === pageId ? "page" : undefined}
              >
                <span>{item.number}</span>
                {item.nav}
                <span aria-hidden="true">↗</span>
              </a>
            ))}
          </nav>
          <div className="docs-sidebar-note">
            <span>π</span>
            <p>{locale === "zh" ? "同一份会话，两种工作方式。" : "Your sessions, in two ways."}</p>
          </div>
        </aside>
        <article className="docs-article" key={page.id}>
          <div className="docs-breadcrumb">
            <a href="#docs">{content.title}</a>
            <span>/</span>
            <span>{page.nav}</span>
          </div>
          <header className="docs-heading">
            <p className="docs-eyebrow">
              <span />
              {page.eyebrow}
            </p>
            <h1>{page.title}</h1>
            <p>{page.summary}</p>
          </header>
          <div className="docs-body">
            {page.sections.map((section, index) => (
              <section
                className="docs-section"
                id={`docs-section-${index + 1}`}
                key={section.title}
              >
                <div className="docs-section-heading">
                  <span>{String(index + 1).padStart(2, "0")}</span>
                  <h2>{section.title}</h2>
                </div>
                {section.paragraphs?.map((paragraph) => (
                  <p key={paragraph}>{paragraph}</p>
                ))}
                {section.code && <CopyableCode code={section.code} locale={locale} />}
                {section.items && (
                  <ul>
                    {section.items.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                )}
                {section.keys && (
                  <div className="docs-key-table">
                    {section.keys.map(([key, description]) => (
                      <div key={key}>
                        <kbd>{key}</kbd>
                        <span>{description}</span>
                      </div>
                    ))}
                  </div>
                )}
                {section.note && (
                  <div className="docs-note">
                    <span aria-hidden="true">✳</span>
                    <p>{section.note}</p>
                  </div>
                )}
              </section>
            ))}
          </div>
          {next && (
            <a className="docs-next" href={`#docs/${next.id}`}>
              <span>
                <small>{content.next}</small>
                <strong>{next.nav}</strong>
              </span>
              <span aria-hidden="true">↗</span>
            </a>
          )}
        </article>
        <aside className="docs-index" aria-label={locale === "zh" ? "本页内容" : "On this page"}>
          <p>{locale === "zh" ? "本页内容" : "ON THIS PAGE"}</p>
          {page.sections.map((section, index) => (
            <button
              key={section.title}
              type="button"
              onClick={() =>
                document
                  .getElementById(`docs-section-${index + 1}`)
                  ?.scrollIntoView({ behavior: "smooth", block: "start" })
              }
            >
              <em>{String(index + 1).padStart(2, "0")}</em>
              {section.title}
            </button>
          ))}
          <div className="docs-index-end">✳</div>
        </aside>
      </div>
    </main>
  );
}
