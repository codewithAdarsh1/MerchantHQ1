import { Fragment, type ReactNode } from "react";
import {
  parseWhatsAppBlocks,
  type WhatsAppInlineToken,
} from "@/lib/whatsapp-format";
import { cn } from "@/lib/utils";

interface WhatsAppFormattedTextProps {
  text: string;
  variant?: "customer" | "ai" | "owner";
  className?: string;
}

function renderInlineTokens(
  tokens: WhatsAppInlineToken[],
  variant: "customer" | "ai" | "owner",
  keyPrefix: string
): ReactNode {
  const isOwner = variant === "owner";

  return tokens.map((token, idx) => {
    const key = `${keyPrefix}-${idx}`;
    switch (token.type) {
      case "text":
        return <Fragment key={key}>{token.value}</Fragment>;
      case "bold":
        return (
          <strong key={key} className="font-semibold">
            {renderInlineTokens(token.children, variant, key)}
          </strong>
        );
      case "italic":
        return (
          <em key={key} className="italic pr-[1px]">
            {renderInlineTokens(token.children, variant, key)}
          </em>
        );
      case "strike":
        return (
          <del key={key} className="line-through opacity-80">
            {renderInlineTokens(token.children, variant, key)}
          </del>
        );
      case "code":
        return (
          <code
            key={key}
            className={cn(
              "font-mono text-[12px] px-1.5 py-0.5 rounded border",
              isOwner
                ? "bg-white/15 border-white/20 text-emerald-200"
                : variant === "ai"
                  ? "bg-white/90 border-emerald-200/80 text-slate-900"
                  : "bg-slate-100 border-slate-200 text-slate-900"
            )}
          >
            {token.value}
          </code>
        );
      case "mono":
        return (
          <code
            key={key}
            className={cn(
              "font-mono text-[12px] px-1.5 py-0.5 rounded tracking-tight",
              isOwner
                ? "bg-slate-800 text-slate-100 border border-white/15"
                : "bg-slate-900/5 text-slate-900 border border-slate-200/80"
            )}
          >
            {token.value}
          </code>
        );
    }
  });
}

export default function WhatsAppFormattedText({
  text,
  variant = "customer",
  className,
}: WhatsAppFormattedTextProps) {
  const blocks = parseWhatsAppBlocks(text);
  const isOwner = variant === "owner";

  if (blocks.length === 0) {
    return <p className={className}>{text}</p>;
  }

  return (
    <div className={cn("space-y-1.5 text-sm leading-relaxed break-words", className)}>
      {blocks.map((block, bIdx) => {
        if (block.type === "mono_block") {
          return (
            <pre
              key={`b-${bIdx}`}
              className={cn(
                "font-mono text-xs rounded-lg p-2.5 overflow-x-auto whitespace-pre-wrap border",
                isOwner
                  ? "bg-slate-800/90 border-white/15 text-slate-100"
                  : variant === "ai"
                    ? "bg-white border-emerald-200/80 text-slate-800"
                    : "bg-slate-50 border-slate-200 text-slate-800"
              )}
            >
              <code>{block.value}</code>
            </pre>
          );
        }

        if (block.type === "quote") {
          return (
            <blockquote
              key={`b-${bIdx}`}
              className={cn(
                "border-l-[3px] pl-3 py-1 rounded-r-md space-y-0.5 text-[13px]",
                isOwner
                  ? "border-emerald-400 bg-white/10 text-slate-100"
                  : variant === "ai"
                    ? "border-emerald-500 bg-white/75 text-slate-700"
                    : "border-slate-300 bg-slate-50 text-slate-700"
              )}
            >
              {block.lines.map((lineTokens, lIdx) => (
                <p key={`q-${bIdx}-${lIdx}`}>
                  {renderInlineTokens(lineTokens, variant, `q-${bIdx}-${lIdx}`)}
                </p>
              ))}
            </blockquote>
          );
        }

        if (block.type === "bullet_list") {
          return (
            <ul
              key={`b-${bIdx}`}
              className="list-disc pl-5 space-y-0.5 marker:text-current"
            >
              {block.items.map((itemTokens, iIdx) => (
                <li key={`ul-${bIdx}-${iIdx}`}>
                  {renderInlineTokens(itemTokens, variant, `ul-${bIdx}-${iIdx}`)}
                </li>
              ))}
            </ul>
          );
        }

        if (block.type === "numbered_list") {
          return (
            <ol
              key={`b-${bIdx}`}
              start={block.start}
              className="list-decimal pl-5 space-y-0.5 marker:font-mono marker:text-xs"
            >
              {block.items.map((itemTokens, iIdx) => (
                <li key={`ol-${bIdx}-${iIdx}`}>
                  {renderInlineTokens(itemTokens, variant, `ol-${bIdx}-${iIdx}`)}
                </li>
              ))}
            </ol>
          );
        }

        return (
          <div key={`b-${bIdx}`} className="space-y-0.5">
            {block.lines.map((lineTokens, lIdx) => (
              <p key={`p-${bIdx}-${lIdx}`}>
                {renderInlineTokens(lineTokens, variant, `p-${bIdx}-${lIdx}`)}
              </p>
            ))}
          </div>
        );
      })}
    </div>
  );
}
