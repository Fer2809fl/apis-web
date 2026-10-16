// @ts-nocheck
type ProtoType = any; type WASocket = any;
import fs from "node:fs";
import path from "node:path";
type CommandContext = any;

export function box(emoji: string, title: string, subtitle?: string, fields?: string[], tip?: string): string {
  let text = `「${emoji}」 *${title}*`;
  if (subtitle) text += `\n\n  ➥ *${subtitle}*`;
  if (fields?.length) text += `\n\n${fields.join("\n")}`;
  if (tip) text += `\n\n> _${tip}_`;
  return text;
}

export function line(label: string, value: string): string {
  return `  ➥ *${label} ›* ${value}`;
}

export function raw(value: string): string {
  return `  ${value}`;
}

export function sep(): string {
  return `  ─ ─ ─ ─ ─ ─ ─ ─ ─`;
}

const BOT_NAME = "ASTA";

export function fancyHeader(emoji: string): string {
  return `*ㅤꨶ〆⁾ ㅤׄㅤ⸼ㅤׄ *͜${emoji}* ㅤ֢ㅤ⸱ㅤᯭִ*`;
}

export function fancyLine(label: string, value: string): string {
  return `ㅤ𓏸𓈒ㅤׄ *${label}* :: ${value}`;
}

export function fancyFooter(): string {
  return `${fancyHeader("⚡")}\n${fancyLine("ʙᴏᴛ", `*${BOT_NAME}*`)}`;
}

export function fancyMessage(
  emoji: string,
  lines: [string, string][],
  extra?: string
): string {
  const parts = [fancyHeader(emoji)];
  for (const [label, value] of lines) {
    parts.push(fancyLine(label, value));
  }
  if (extra) parts.push(`\n${extra}`);
  parts.push(`\n${fancyFooter()}`);
  return parts.join("\n");
}

export function fancyError(message: string): string {
  return fancyMessage("❌", [["ᴇʀʀᴏʀ", message]]);
}

export function styledSuccess(icon: string, title: string, subtitle: string, message: string, tip?: string): string {
  return (
    `「${icon}」 *${title}*\n` +
    `  ➥ *${subtitle}*\n\n` +
    `${message}` +
    (tip ? `\n\n> 💡 ${tip}` : "")
  );
}

export function styledError(title: string, message: string): string {
  return `「❌」 *${title}*\n  ➥ *${message}*`;
}

export function styledInfo(icon: string, title: string, message: string): string {
  return `「${icon}」 *${title}*\n\n${message}`;
}

export function boxLine(label: string, value: string): string {
  return `║. .┊⩩﹕*${label} »* ${value}`;
}

export function boxOpen(): string {
  return "╔┅┉✦┉┅✦┅┉✦┉┅✦┉┅┅❥⧽";
}

export function boxClose(): string {
  return "╚┅┉✦┉┅✦┅┉✦┉┅✦┉┅┅❥⧽";
}

export function categoryHeader(name: string): string {
  return `╔⚎⚎⊹ *｟ ${name} ｠* ⊹⚎╼❥⧽⧽`;
}

export function categoryFooter(wm: string): string {
  return `╚⚎⚎⊹ *⧼ ${wm} ⧽* ⊹⚎╼❥⧽⧽`;
}

export function cmdItem(prefix: string, cmd: string, desc: string): string {
  return `■ *${prefix}${cmd}*\n> ✦ » ${desc}`;
}

export function divider(): string {
  return "ˏ⸉ˋ‿̩͙‿̩̩̽‿̩͙‿̩̥̩‿̩̩̽‿̩͙‿̩̩̽‿̩͙‿̩̩̽‿̩͙‿̩͙‿̩̩̽‿̩͙‿̩̥̩‿̩̩̽‿̩͙'⸊ˎ";
}

export function uptime(): string {
  const seg = Math.floor(process.uptime());
  const d = Math.floor(seg / 86400);
  const h = Math.floor((seg % 86400) / 3600);
  const m = Math.floor((seg % 3600) / 60);
  const s = seg % 60;
  const partes: string[] = [];
  if (d) partes.push(`${d}d`);
  if (h) partes.push(`${h}h`);
  if (m) partes.push(`${m}m`);
  partes.push(`${s}s`);
  return partes.join(" ");
}


export interface ListRow {
  title: string;
  description?: string;
  id: string;
}

export interface ListSection {
  title: string;
  rows: ListRow[];
}

export interface ListMenuOptions {
  title: string;
  body: string;
  footer?: string;
  buttonText: string;
  sections: ListSection[];
}

export async function sendListMenu(ctx: CommandContext, opts: ListMenuOptions): Promise<void> {
  const { sock, chatId, msg, sender } = ctx;
  const userJid = sock.user?.id ?? sender;

  try {
    const nativeFlowPayload = {
      body: { text: opts.body },
      footer: { text: opts.footer ?? "" },
      nativeFlowMessage: {
        buttons: [
          { name: "single_select", buttonParamsJson: JSON.stringify({ has_multiple_buttons: true }) },
          {
            name: "single_select",
            buttonParamsJson: JSON.stringify({
              title: opts.buttonText,
              sections: opts.sections.map((s) => ({
                title: s.title,
                highlight_label: "",
                rows: s.rows.map((r) => ({
                  title: r.title,
                  description: r.description ?? "",
                  id: r.id,
                })),
              })),
              has_multiple_buttons: true,
            }),
          },
        ],
        messageParamsJson: JSON.stringify({}),
      },
      contextInfo: {
        mentionedJid: [sender],
      },
    };

    const { generateWAMessageFromContent } = await import("baileysx");

    const m = generateWAMessageFromContent(
      chatId,
      {
        viewOnceMessage: {
          message: {
            messageContextInfo: {
              deviceListMetadata: {},
              deviceListMetadataVersion: 1,
            },
            interactiveMessage: nativeFlowPayload as any,
          },
        },
      },
      { quoted: msg as any, userJid },
    );

    if (!m.message) {
      throw new Error("No se pudo generar el contenido del menú interactivo");
    }

    await sock.relayMessage(chatId, m.message, {
      messageId: m.key.id ?? undefined,
    });
  } catch (err) {
    console.error("[interactive] Error al generar la lista:", err);
    await ctx.reply(
      `❌ *No se pudo mostrar el menú interactivo*\n` +
      `🧾 Detalle: ${err instanceof Error ? err.message : String(err)}`
    );
  }
}



function visualWidth(text: string): number {
  return [...text].length;
}

function padCell(text: string, width: number): string {
  const gap = width - visualWidth(text);
  return gap > 0 ? text + " ".repeat(gap) : text;
}

export async function sendTable(
  ctx: CommandContext,
  title: string,
  headers: string[],
  rows: string[][],
  footer?: string,
): Promise<void> {
  const colCount = headers.length;
  const widths = Array.from({ length: colCount }, (_, i) =>
    Math.max(
      visualWidth(headers[i] ?? ""),
      ...rows.map((r) => visualWidth(r[i] ?? "")),
    ),
  );

  const renderRow = (cells: string[]) =>
    "│ " + cells.map((c, i) => padCell(c ?? "", widths[i])).join(" │ ") + " │";

  const renderSeparator = (left: string, mid: string, right: string, fill = "─") =>
    left + widths.map((w) => fill.repeat(w + 2)).join(mid) + right;

  const lines: string[] = [];
  lines.push(renderSeparator("┌", "┬", "┐"));
  lines.push(renderRow(headers));
  lines.push(renderSeparator("├", "┼", "┤"));
  for (const row of rows) lines.push(renderRow(row));
  lines.push(renderSeparator("└", "┴", "┘"));

  const text =
    `*${title}*\n\n` +
    "```" + lines.join("\n") + "```" +
    (footer ? `\n\n> _${footer}_` : "");

  await ctx.sock.sendMessage(ctx.chatId, { text }, { quoted: ctx.msg as any });
}

export interface CarouselButton {
  displayText: string;
  type?: "quick_reply" | "cta_url";
  id?: string;
  url?: string;
}

export type PreparedCard = any;

export async function prepareCard(
  sock: WASocket,
  imageUrl: string | Buffer,
  title: string,
  description: string,
  buttons: CarouselButton[] = [],
): Promise<PreparedCard> {
  const { generateWAMessageContent, proto } = await import("baileysx");

  const imageContent = await generateWAMessageContent(
    { image: typeof imageUrl === "string" ? { url: imageUrl } : imageUrl },
    { upload: (sock as any).waUploadToServer },
  );

  const nativeFlowButtons = buttons.map((b) => {
    if (b.type === "cta_url") {
      return {
        name: "cta_url",
        buttonParamsJson: JSON.stringify({
          display_text: b.displayText,
          url: b.url,
        }),
      };
    }
    return {
      name: "quick_reply",
      buttonParamsJson: JSON.stringify({ display_text: b.displayText, id: b.id }),
    };
  });

  return (proto as any).Message.InteractiveMessage.create({
    header: (proto as any).Message.InteractiveMessage.Header.create({
      title,
      hasMediaAttachment: true,
      imageMessage: imageContent.imageMessage,
    }),
    body: (proto as any).Message.InteractiveMessage.Body.create({ text: description }),
    nativeFlowMessage: (proto as any).Message.InteractiveMessage.NativeFlowMessage.create({
      buttons: nativeFlowButtons,
    }),
  });
}

export async function sendCarousel(
  sock: WASocket,
  chatId: string,
  cards: PreparedCard[],
  body = "",
  msg?: ProtoType.IWebMessageInfo,
): Promise<void> {
  try {
    const { generateWAMessageFromContent, proto } = await import("baileysx");

    const interactiveMessage = (proto as any).Message.InteractiveMessage.create({
      body: (proto as any).Message.InteractiveMessage.Body.create({ text: body }),
      carouselMessage: (proto as any).Message.InteractiveMessage.CarouselMessage.create({
        cards,
      }),
    });

    const waMsg = generateWAMessageFromContent(
      chatId,
      {
        viewOnceMessage: {
          message: {
            messageContextInfo: {
              deviceListMetadata: {},
              deviceListMetadataVersion: 2,
            },
            interactiveMessage,
          },
        },
      },
      { quoted: msg as any, userJid: "" } as any,
    );

    if (!waMsg.message) {
      throw new Error("No se pudo generar el contenido del carrusel");
    }

    await sock.relayMessage(chatId, waMsg.message, {
      messageId: waMsg.key.id ?? undefined,
    });
  } catch (err) {
    console.error("[cards] Error al generar el carrusel:", err);
    await sock.sendMessage(chatId, {
      text:
        `❌ *No se pudo mostrar el carrusel*\n` +
        `🧾 Detalle: ${err instanceof Error ? err.message : String(err)}`,
    }, { quoted: msg as any });
  }
}

export type RichButtonType = "OPEN_URL";

export interface RichButton {
  text: string;
  type: RichButtonType;
  url: string;
}

export interface RichTableData {
  headers: string[];
  rows: string[][];
  title?: string;
}

export type RichItem =
  | { type: "text"; text: string }
  | { type: "image"; url: string; mimeType?: string }
  | { type: "table"; data: RichTableData }
  | { type: "button"; button: RichButton }
  | { type: "buttons"; buttons: RichButton[] };

const AI_RICH_RESPONSE_TEXT = 2;

export function buildRichSections(items: RichItem[]) {
  const submessages: any[] = [];
  const sections: any[] = [];

  for (const item of items) {
    switch (item.type) {
      case "text": {
        submessages.push({
          messageType: AI_RICH_RESPONSE_TEXT,
          messageText: item.text,
        });
        sections.push({
          view_model: {
            primitive: {
              text: item.text,
              __typename: "GenAIMarkdownTextUXPrimitive",
            },
            __typename: "GenAISingleLayoutViewModel",
          },
        });
        break;
      }

      case "image": {
        const media = {
          url: item.url,
          mime_type: item.mimeType ?? "image/jpeg",
          __typename: "GenAIMediaItem",
        };
        sections.push({
          view_model: {
            primitive: {
              preview_image: media,
              full_image: media,
              __typename: "GenAIImagePrimitive",
            },
            __typename: "GenAISingleLayoutViewModel",
          },
        });
        break;
      }

      case "table": {
        const { headers, rows, title } = item.data;
        const maxLen = Math.max(headers.length, ...rows.map((r) => r.length));
        const pad = (arr: string[]) => [
          ...arr,
          ...Array(maxLen - arr.length).fill(""),
        ];
        const unified_rows = [
          { is_header: true, cells: pad(headers) },
          ...rows.map((r) => ({ is_header: false, cells: pad(r) })),
        ];

        if (title) {
          sections.push({
            view_model: {
              primitive: {
                text: title,
                __typename: "GenAIMarkdownTextUXPrimitive",
              },
              __typename: "GenAISingleLayoutViewModel",
            },
          });
        }

        sections.push({
          view_model: {
            primitive: {
              rows: unified_rows,
              __typename: "GenATableUXPrimitive",
            },
            __typename: "GenAISingleLayoutViewModel",
          },
        });
        break;
      }

      case "button": {
        sections.push({
          view_model: {
            primitive: {
              cta_text: item.button.text,
              cta_type: item.button.type,
              cta_url: item.button.url,
              __typename: "GenAIFooterActionPrimitive",
            },
            __typename: "GenAISingleLayoutViewModel",
          },
        });
        break;
      }

      case "buttons": {
        for (const btn of item.buttons) {
          sections.push({
            view_model: {
              primitive: {
                cta_text: btn.text,
                cta_type: btn.type,
                cta_url: btn.url,
                __typename: "GenAIFooterActionPrimitive",
              },
              __typename: "GenAISingleLayoutViewModel",
            },
          });
        }
        break;
      }
    }
  }

  return { submessages, sections };
}

export interface SendRichMessageOptions {
  disclaimer?: string;
  botJid?: string;
}

export async function sendRichMessage(
  sock: any,
  jid: string,
  items: RichItem[],
  quoted?: any,
  options: SendRichMessageOptions = {},
) {
  const { proto, generateWAMessageFromContent } = await import("baileysx");
  const { randomUUID } = await import("crypto");

  const { submessages, sections } = buildRichSections(items);

  const data = Buffer.from(
    JSON.stringify({ response_id: randomUUID(), sections }),
    "utf8",
  );

  const m = generateWAMessageFromContent(
    jid,
    {
      messageContextInfo: {
        deviceListMetadata: {},
        deviceListMetadataVersion: 2,
        botMetadata: {
          pluginMetadata: {},
          messageDisclaimerText: options.disclaimer ?? "Powered by Fernando",
        },
      },
      botForwardedMessage: {
        message: {
          richResponseMessage: {
            messageType:
              proto.AIRichResponseMessageType.AI_RICH_RESPONSE_TYPE_STANDARD,
            submessages,
            unifiedResponse: { data },
            contextInfo: {
              isForwarded: true,
              forwardingScore: 1,
              forwardedAiBotMessageInfo: { botJid: options.botJid ?? "0@bot" },
              forwardOrigin: proto.ContextInfo.ForwardOrigin.META_AI,
            },
          },
        },
      },
    },
    {
      quoted,
      userJid: sock.user?.id ?? "",
    } as any,
  );

  await sock.relayMessage(jid, m.message!, { messageId: m.key.id! });
  return m;
}

export interface FlowNode {
  id: string;
  type: string;
  x: number;
  y: number;
  config: Record<string, any>;
}

export interface FlowEdge {
  source: string;
  target: string;
}

export interface FlowData {
  nodes: FlowNode[];
  edges: FlowEdge[];
}

export interface GeneratedPlugin {
  fileName: string;
  code: string;
  filePath: string;
}

export interface GeneratedManifest {
  fileName: string;
  json: string;
}

export function generateManifest(
  name: string,
  prefix: string,
  description: string,
  nodes: FlowNode[],
  variables: Record<string, string>,
): GeneratedManifest {
  const manifest = {
    name,
    prefix,
    version: "1.0.0",
    description: description || "Comando generado desde flujo visual",
    type: "flow-plugin",
    engine: "asta-bot",
    nodeCount: nodes.length,
    variables: Object.keys(variables).length > 0 ? variables : undefined,
    generatedAt: new Date().toISOString(),
    nodeSummary: nodes.map(n => ({ type: n.type })),
  };

  return {
    fileName: `${name}.json`,
    json: JSON.stringify(manifest, null, 2),
  };
}

export function convertToESM(code: string): string {
  let esm = code;
  
  esm = esm.replace(/require\("(axios|fs|path)"\)/g, '$1');
  
  return esm;
}

export function generatePluginFromFlow(
  flowData: FlowData & { scope?: string },
  commandName: string,
  prefix: string,
  subbotSessionId: string,
  permissions: { level: "all" | "premium" | "owner"; premium: boolean },
  description: string,
  variables: Record<string, string>,
): GeneratedPlugin {
  const { nodes, edges } = flowData;
  const scope = flowData.scope || "both";

  const executionOrder = buildExecutionOrder(nodes, edges);

  const code = generateCommandCode(
    commandName,
    prefix,
    executionOrder,
    nodes,
    permissions,
    description,
    variables,
    scope,
  );

  const fileName = `${commandName}.js`;

  return {
    fileName,
    code,
    filePath: path.join("plugins", fileName),
  };
}

export function savePluginToDisk(
  plugin: GeneratedPlugin,
  pluginsDir: string,
): boolean {
  try {
    if (!fs.existsSync(pluginsDir)) {
      fs.mkdirSync(pluginsDir, { recursive: true });
    }

    const fullPath = path.join(pluginsDir, plugin.fileName);
    fs.writeFileSync(fullPath, plugin.code, "utf-8");
    console.log(`[Plugin] Saved: ${fullPath}`);
    return true;
  } catch (err) {
    console.error("[Plugin] Error saving:", err);
    return false;
  }
}

export function deletePlugin(pluginsDir: string, fileName: string): boolean {
  try {
    const fullPath = path.join(pluginsDir, fileName);
    if (fs.existsSync(fullPath)) {
      fs.unlinkSync(fullPath);
      console.log(`[Plugin] Deleted: ${fullPath}`);
      return true;
    }
    return false;
  } catch (err) {
    console.error("[Plugin] Error deleting:", err);
    return false;
  }
}

function buildExecutionOrder(
  nodes: FlowNode[],
  edges: any[],
): FlowNode[] {
  // Normalize edges: support both {source,target} and {from,to}
  const normEdges = edges.map(e => ({
    source: e.source || e.from,
    target: e.target || e.to
  })).filter(e => e.source && e.target);

  const targets = new Set(normEdges.map((e) => e.target));
  const roots = nodes.filter((n) => !targets.has(n.id));

  const visited = new Set<string>();
  const order: FlowNode[] = [];

  function visit(nodeId: string) {
    if (visited.has(nodeId)) return;
    visited.add(nodeId);

    const node = nodes.find((n) => n.id === nodeId);
    if (node) order.push(node);

    const children = normEdges
      .filter((e) => e.source === nodeId)
      .map((e) => e.target);
    for (const childId of children) {
      visit(childId);
    }
  }

  for (const root of roots) {
    visit(root.id);
  }

  // Recorre también componentes desconectados y ciclos completos.
  for (const node of nodes) {
    if (!visited.has(node.id)) visit(node.id);
  }

  return order;
}

function generateCommandCode(
  name: string,
  prefix: string,
  executionOrder: FlowNode[],
  allNodes: FlowNode[],
  permissions: { level: "all" | "premium" | "owner"; premium: boolean },
  description: string,
  variables: Record<string, string>,
  scope: string = "both",
): string {
  const bodyLines = generateBodyCode(executionOrder, allNodes, variables);

  const permChecks = buildPermissionChecks(permissions);
  const scopeCheck = buildScopeCheck(scope);

  const bodyWithESM = convertToESM(
    `// ─── Plugin generado automáticamente por Asta Bot Web ───
// Comando: ${prefix}${name}
// Descripci\u00f3n: ${description || "Sin descripci\u00f3n"}
// Generado: ${new Date().toISOString()}




export default {
  name: "${name}",
  aliases: [],
  description: "${description || "Comando generado desde flujo visual"}",
  category: "plugins",
  execute: async (context) => {
    let { sock, m, msg, message, args = [], userDb } = context;
    m = m || msg || message;
    try {
      ${permChecks}
      ${scopeCheck}

      // ─── Variables del comando ───
      const vars = {
        usuario: m?.pushName || "Usuario",
        nombre: m?.pushName || "",
        numero: m?.key?.remoteJid?.replace(/[^0-9]/g, "") || "",
        mensaje: args.join(" ") || "",
        grupo: m?.key?.remoteJid?.includes("g.us") ? m.key.remoteJid : "",
        fecha: new Date().toLocaleDateString("es-ES"),
        hora: new Date().toLocaleTimeString("es-ES"),
        prefijo: "${prefix}",
        comando: "${name}",
      ${Object.entries(variables)
        .map(([k, v]) => `"${k}": ${JSON.stringify(v)},`)
        .join("\n      ")}
      };

      ${bodyLines}

    } catch (err) {
      console.error("[Plugin ${name}] Error:", err);
      await sock.sendMessage(m.key.remoteJid, {
        text: \`❌ *Error ejecutando \` + "${prefix}${name}" + \`*\\n\\n\${err.message || "Error desconocido"}\`
      });
    }
  }
};
`
  );

  const cleaned = bodyWithESM.replace(/const (fs|path) = \1;\n?/g, '');

  return cleaned;
}

function buildPermissionChecks(permissions: {
  level: "all" | "premium" | "owner";
  premium: boolean;
}): string {
  const checks: string[] = [];

  if (permissions.level === "owner") {
    checks.push(`
    // Solo due\u00f1o
    const ownerNumber = process.env.OWNER_NUMBER || "521";
    const sender = m?.key?.remoteJid || "";
    if (!sender.includes(ownerNumber.replace(/[^0-9]/g, ""))) {
      return await sock.sendMessage(m.key.remoteJid, {
        text: "❌ *Este comando solo est\u00e1 disponible para el due\u00f1o del bot.*"
      });
    }`);
  }

  if (permissions.premium) {
    checks.push(`
    // Solo premium
    const isPremium = await userDb?.get(m?.key?.remoteJid)?.premium || false;
    if (!isPremium) {
      return await sock.sendMessage(m.key.remoteJid, {
        text: "\u2b50 *Este comando es exclusivo para usuarios premium.*\\n\\nUsa .buy para obtener premium."
      });
    }`);
  }

  return checks.join("\n");
}

function buildScopeCheck(scope: string): string {
  if (scope === "group") {
    return `
      // Solo en grupos
      if (!m?.key?.remoteJid?.endsWith("@g.us")) {
        return await sock.sendMessage(m.key.remoteJid, {
          text: "❌ *Este comando solo funciona en grupos.*"
        });
      }`;
  }
  if (scope === "private") {
    return `
      // Solo en chats privados
      if (m?.key?.remoteJid?.endsWith("@g.us")) {
        return await sock.sendMessage(m.key.remoteJid, {
          text: "❌ *Este comando solo funciona en chats privados.*"
        });
      }`;
  }
  return ""; // both
}

function generateBodyCode(
  executionOrder: FlowNode[],
  allNodes: FlowNode[],
  variables: Record<string, string>,
): string {
  if (executionOrder.length === 0) {
    return `// Sin nodos en el flujo
    await sock.sendMessage(m.key.remoteJid, {
      text: "\u26a0\ufe0f *Este comando no tiene acciones configuradas.*"
    });`;
  }

  const lines: string[] = [];
  const indent = "      ";

  for (let i = 0; i < executionOrder.length; i++) {
    const node = executionOrder[i];
    const prevId = i > 0 ? executionOrder[i - 1].id : null;
    const nodeCode = generateNodeCode(node, allNodes, variables, indent, prevId);
    lines.push(nodeCode);
  }

  return lines.join("\n\n");
}

function genCode(strings: TemplateStringsArray, ...values: any[]): string {
  let result = "";
  for (let i = 0; i < strings.length; i++) {
    result += strings[i];
    if (i < values.length) result += values[i];
  }
  return result;
}

function generateNodeCode(
  node: FlowNode,
  allNodes: FlowNode[],
  variables: Record<string, string>,
  indent: string,
  prevNodeId: string | null,
): string {
  const c = node.config || {};
  const p = indent;

  const codeLines: string[] = [];

  switch (node.type) {
    case "event_message":
      codeLines.push(
        p + "// [Evento] Mensaje recibido",
        p + "const mensajeRecibido = args.join(\" \") || m?.message?.conversation || \"\";"
      );
      return codeLines.join("\n");

    case "event_command":
      codeLines.push(
        p + "// [Evento] Comando detectado: " + (c.commandName || "nombre_comando"),
        p + "const comandoEjecutado = \"" + (c.commandName || "nombre_comando") + "\";"
      );
      return codeLines.join("\n");

    case "event_group_join":
      return p + "// [Evento] Usuario entr\u00f3 al grupo (requiere listeners aparte)";

    case "event_group_leave":
      return p + "// [Evento] Usuario sali\u00f3 del grupo (requiere listeners aparte)";

    case "event_image":
      return p + "// [Evento] Imagen recibida\n" +
        p + "if (!m?.message?.imageMessage) {\n" +
        p + "  return await sock.sendMessage(m.key.remoteJid, { text: \"\\u274c Env\u00eda una imagen con el comando.\" });\n" +
        p + "}\n" +
        p + "const imagenBuffer = await m?.message?.imageMessage?.download?.() || null;";

    case "event_audio":
      return p + "// [Evento] Audio recibido\n" +
        p + "if (!m?.message?.audioMessage) {\n" +
        p + "  return await sock.sendMessage(m.key.remoteJid, { text: \"\\u274c Env\u00eda un audio con el comando.\" });\n" +
        p + "}\n" +
        p + "const audioBuffer = await m?.message?.audioMessage?.download?.() || null;";

    case "event_sticker":
      return p + "// [Evento] Sticker recibido\n" +
        p + "if (!m?.message?.stickerMessage) {\n" +
        p + "  return await sock.sendMessage(m.key.remoteJid, { text: \"\\u274c Env\u00eda un sticker con el comando.\" });\n" +
        p + "}";

    case "send_text": {
      const msg = replaceVariables(c.message || "Hola {{usuario}}!", variables);
      const mention = c.mention ? "\\n        mentions: [m?.key?.remoteJid || \"\"]" : "";
      return p + "// \ud83d\udcdd Enviar mensaje de texto\n" +
        p + "const textMsg = `" + msg + "`;\n" +
        p + "const mentionedJids = " + (c.mention ? "[m?.key?.remoteJid || \"\"]" : "undefined") + ";\n" +
        p + "await sock.sendMessage(m.key.remoteJid, {\n" +
        p + "  text: textMsg" + mention + "\n" +
        p + "});";
    }

    case "send_image": {
      const imageUrl = replaceVariables(c.imageUrl || "", variables);
      const caption = replaceVariables(c.caption || "", variables);
      return p + "// \ud83d\udcf7 Enviar imagen\n" +
        p + "const imageUrl = \"" + imageUrl + "\";\n" +
        p + "if (imageUrl) {\n" +
        p + "  await sock.sendMessage(m.key.remoteJid, {\n" +
        p + "    image: { url: imageUrl },\n" +
        p + "    caption: `" + caption + "`\n" +
        p + "  });\n" +
        p + "}";
    }

    case "send_location": {
      const latitude = Number(c.latitude);
      const longitude = Number(c.longitude);
      const locationName = replaceVariables(c.name || "Ubicación", variables);
      const address = replaceVariables(c.address || "", variables);
      if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) {
        return p + "await sock.sendMessage(m.key.remoteJid, { text: \"❌ La ubicación necesita latitud y longitud válidas.\" });";
      }
      return p + "// Enviar ubicación de WhatsApp\n" +
        p + "await sock.sendMessage(m.key.remoteJid, { location: { degreesLatitude: " + latitude + ", degreesLongitude: " + longitude + ", name: " + JSON.stringify(locationName) + ", address: " + JSON.stringify(address) + " } });";
    }

    case "send_buttons": {
      const body = replaceVariables(c.message || c.body || "Elige una opción", variables);
      const footer = replaceVariables(c.footer || "", variables);
      const buttonRows = Array.isArray(c.buttons) ? c.buttons : [];
      const buttonsJson = JSON.stringify(buttonRows.slice(0, 3).map((b: any, i: number) => ({ name: "quick_reply", buttonParamsJson: JSON.stringify({ display_text: String(b.text || b.title || ("Opción " + (i + 1))).slice(0, 25), id: String(b.id || b.command || (prefix + "menu")).slice(0, 200) }) })));
      return p + "// Botones nativos de WhatsApp\n" +
        p + "const { generateWAMessageFromContent } = await import(\"baileysx\");\n" +
        p + "const flowButtons = " + buttonsJson + ";\n" +
        p + "if (!flowButtons.length) { await sock.sendMessage(m.key.remoteJid, { text: " + JSON.stringify(body) + " }); } else {\n" +
        p + "  const interactive = { body: { text: " + JSON.stringify(body) + " }, footer: { text: " + JSON.stringify(footer) + " }, nativeFlowMessage: { buttons: flowButtons, messageParamsJson: JSON.stringify({}) } };\n" +
        p + "  const outgoing = generateWAMessageFromContent(m.key.remoteJid, { viewOnceMessage: { message: { messageContextInfo: { deviceListMetadata: {}, deviceListMetadataVersion: 1 }, interactiveMessage: interactive } } }, { quoted: m, userJid: sock.user?.id || \"\" });\n" +
        p + "  if (!outgoing.message) throw new Error(\"No se pudo crear el mensaje con botones\");\n" +
        p + "  await sock.relayMessage(m.key.remoteJid, outgoing.message, { messageId: outgoing.key.id });\n" +
        p + "}";
    }

    case "send_catalog":
    case "send_product_card": {
      const imageUrl = replaceVariables(c.imageUrl || c.image || "", variables);
      const title = replaceVariables(c.title || c.name || "Producto", variables);
      const caption = replaceVariables(c.caption || c.description || "", variables);
      const url = replaceVariables(c.url || "", variables);
      return p + "// Tarjeta visual de imagen y descripción\n" +
        p + "const cardImageUrl = " + JSON.stringify(imageUrl) + ";\n" +
        p + "if (cardImageUrl) await sock.sendMessage(m.key.remoteJid, { image: { url: cardImageUrl }, caption: " + JSON.stringify("*" + title + "*\n\n" + caption) + " });\n" +
        (url ? p + "await sock.sendMessage(m.key.remoteJid, { text: " + JSON.stringify("Ver más: " + url) + " });" : "");
    }
    case "send_video": {
      const videoUrl = replaceVariables(c.videoUrl || "", variables);
      const caption = replaceVariables(c.caption || "", variables);
      return p + "// \ud83c\udfac Enviar video\n" +
        p + "const videoUrl = \"" + videoUrl + "\";\n" +
        p + "if (videoUrl) {\n" +
        p + "  await sock.sendMessage(m.key.remoteJid, {\n" +
        p + "    video: { url: videoUrl },\n" +
        p + "    caption: `" + caption + "`\n" +
        p + "  });\n" +
        p + "}";
    }

    case "send_audio":
      return p + "// \ud83d\udd0a Enviar audio\n" +
        p + "const audioUrl = \"" + replaceVariables(c.audioUrl || "", variables) + "\";\n" +
        p + "if (audioUrl) {\n" +
        p + "  await sock.sendMessage(m.key.remoteJid, {\n" +
        p + "    audio: { url: audioUrl },\n" +
        p + "    mimetype: \"audio/mp4\"\n" +
        p + "  });\n" +
        p + "}";

    case "send_sticker":
      return p + "// \ud83c\udfad Enviar sticker\n" +
        p + "const stickerUrl = \"" + replaceVariables(c.imageUrl || "", variables) + "\";\n" +
        p + "if (stickerUrl) {\n" +
        p + "  const stickerBuffer = await require(\"axios\").get(stickerUrl, { responseType: \"arraybuffer\" }).then(r => r.data);\n" +
        p + "  await sock.sendMessage(m.key.remoteJid, {\n" +
        p + "    sticker: Buffer.from(stickerBuffer)\n" +
        p + "  });\n" +
        p + "}";

    case "send_document": {
      const docUrl = replaceVariables(c.documentUrl || "", variables);
      const caption = replaceVariables(c.caption || "", variables);
      return p + "// \ud83d\udcc4 Enviar documento\n" +
        p + "const docUrl = \"" + docUrl + "\";\n" +
        p + "if (docUrl) {\n" +
        p + "  await sock.sendMessage(m.key.remoteJid, {\n" +
        p + "    document: { url: docUrl },\n" +
        p + "    fileName: \"" + (c.fileName || "documento.pdf") + "\",\n" +
        p + "    caption: `" + caption + "`\n" +
        p + "  });\n" +
        p + "}";
    }

    case "reply_message":
      return p + "// \u21a9\ufe0f Responder al mensaje\n" +
        p + "await sock.sendMessage(m.key.remoteJid, {\n" +
        p + "  text: `" + replaceVariables(c.message || "", variables) + "`,\n" +
        p + "}, { quoted: m });";

    case "react_message":
      return p + "// \ud83d\ude0a Reaccionar al mensaje\n" +
        p + "await sock.sendMessage(m.key.remoteJid, {\n" +
        p + "  react: {\n" +
        p + "    key: m.key,\n" +
        p + "    text: \"" + (c.emoji || "\ud83d\udc4d") + "\"\n" +
        p + "  }\n" +
        p + "});";

    case "condition": {
      const varRef = c.variable || "mensaje";
      const val = c.value || "";
      const falseBlock = c.falseMessage
        ? "await sock.sendMessage(m.key.remoteJid, { text: `" + c.falseMessage + "` });"
        : "return;";
      if (c.operator === "equals") {
        return p + "// \ud83d\udd00 Condici\u00f3n: var." + varRef + " == " + val + "\n" +
          p + "if (vars." + varRef + " === \"" + val + "\") {\n" +
          p + "  // True branch\n" +
          p + "} else {\n" +
          p + "  " + falseBlock + "\n" +
          p + "}";
      }
      if (c.operator === "contains") {
        return p + "// \ud83d\udd00 Condici\u00f3n: var." + varRef + " contiene " + val + "\n" +
          p + "if (vars." + varRef + ".includes(\"" + val + "\")) {\n" +
          p + "  // True branch\n" +
          p + "} else {\n" +
          p + "  " + falseBlock + "\n" +
          p + "}";
      }
      return p + "// \ud83d\udd00 Condici\u00f3n simple\n" + p + "// Evaluar condici\u00f3n...";
    }

    case "delay":
      return p + "// \u23f1\ufe0f Esperar " + (c.seconds || 5) + " segundos\n" +
        p + "await new Promise(resolve => setTimeout(resolve, " + ((c.seconds || 5) * 1000) + "));";

    case "api_request": {
      const method = c.method || "GET";
      const url = replaceVariables(c.url || "", variables);
      return p + "// \ud83c\udf10 API Request: " + method + " " + url + "\n" +
        p + "try {\n" +
        p + "  const apiOptions = {\n" +
        p + "    method: \"" + method + "\",\n" +
        p + "    url: \"" + url + "\",\n" +
        p + "    headers: " + (c.headers || "{}") + ",\n" +
        (method !== "GET" ? p + "    data: " + (c.body || "{}") + ",\n" : "") +
        p + "    timeout: 30000\n" +
        p + "  };\n" +
        p + "  const apiResponse = await axios(apiOptions);\n" +
        p + "  vars.respuesta_api = JSON.stringify(apiResponse.data);\n" +
        p + "  vars.api_status = apiResponse.status;\n" +
        p + "} catch (apiErr) {\n" +
        p + "  vars.api_error = apiErr?.message || \"Error de conexi\u00f3n\";\n" +
        p + "  vars.respuesta_api = JSON.stringify({ error: vars.api_error });\n" +
        p + "}";
    }

    case "download_video":
      return p + "// \ud83d\udce5 Descargar video\n" +
        p + "const videoDownloadUrl = \"" + replaceVariables(c.url || "", variables) + "\";\n" +
        p + "if (videoDownloadUrl) {\n" +
        p + "  try {\n" +
        p + "    const videoResp = await axios.get(videoDownloadUrl, { responseType: \"arraybuffer\", timeout: 60000 });\n" +
        p + "    vars.video_buffer = Buffer.from(videoResp.data);\n" +
        p + "    await sock.sendMessage(m.key.remoteJid, {\n" +
        p + "      video: vars.video_buffer,\n" +
        p + "      caption: `" + replaceVariables(c.caption || "\u2705 Video descargado", variables) + "`\n" +
        p + "    });\n" +
        p + "  } catch (e) {\n" +
        p + "    await sock.sendMessage(m.key.remoteJid, { text: `\u274c Error descargando video: ${e.message}` });\n" +
        p + "  }\n" +
        p + "}";

    case "download_audio":
      return p + "// \ud83c\udfb5 Descargar audio/m\u00fasica\n" +
        p + "const audioDownloadUrl = \"" + replaceVariables(c.url || "", variables) + "\";\n" +
        p + "if (audioDownloadUrl) {\n" +
        p + "  try {\n" +
        p + "    const audioResp = await axios.get(audioDownloadUrl, { responseType: \"arraybuffer\", timeout: 60000 });\n" +
        p + "    vars.audio_buffer = Buffer.from(audioResp.data);\n" +
        p + "    await sock.sendMessage(m.key.remoteJid, {\n" +
        p + "      audio: vars.audio_buffer,\n" +
        p + "      mimetype: \"audio/mp4\"\n" +
        p + "    });\n" +
        p + "  } catch (e) {\n" +
        p + "    await sock.sendMessage(m.key.remoteJid, { text: `\u274c Error descargando audio: ${e.message}` });\n" +
        p + "  }\n" +
        p + "}";

    case "create_sticker":
      return p + "// \ud83c\udfa8 Crear sticker\n" +
        p + "const stickerImageUrl = \"" + replaceVariables(c.imageUrl || "", variables) + "\";\n" +
        p + "if (stickerImageUrl) {\n" +
        p + "  try {\n" +
        p + "    const stickerResp = await axios.get(stickerImageUrl, { responseType: \"arraybuffer\", timeout: 30000 });\n" +
        p + "    const stickerBuffer = Buffer.from(stickerResp.data);\n" +
        p + "    await sock.sendMessage(m.key.remoteJid, {\n" +
        p + "      sticker: stickerBuffer\n" +
        p + "    });\n" +
        p + "  } catch (e) {\n" +
        p + "    await sock.sendMessage(m.key.remoteJid, { text: `\u274c Error creando sticker: ${e.message}` });\n" +
        p + "  }\n" +
        p + "}";

    case "ai_agent":
      return p + "// \ud83e\udd16 AI Agent\n" +
        p + "const aiPrompt = `" + replaceVariables(c.prompt || "Responde: {{mensaje}}", variables) + "`;\n" +
        p + "try {\n" +
        p + "  const aiResponse = await axios.post(\n" +
        p + "    \"" + (c.apiUrl || "https://api.openai.com/v1/chat/completions") + "\",\n" +
        p + "    {\n" +
        p + "      model: \"" + (c.model || "gpt-3.5-turbo") + "\",\n" +
        p + "      messages: [\n" +
        p + "        { role: \"system\", content: \"" + (c.systemPrompt || "Eres un asistente \u00fatil.") + "\" },\n" +
        p + "        { role: \"user\", content: aiPrompt }\n" +
        p + "      ],\n" +
        p + "      max_tokens: " + (c.maxTokens || 500) + "\n" +
        p + "    },\n" +
        p + "    {\n" +
        p + "      headers: {\n" +
        p + "        \"Authorization\": `Bearer ${process.env." + (c.apiKeyVar || "AI_API_KEY") + "}`,\n" +
        p + "        \"Content-Type\": \"application/json\"\n" +
        p + "      },\n" +
        p + "      timeout: 30000\n" +
        p + "    }\n" +
        p + "  );\n" +
        p + "  vars.ai_response = aiResponse?.data?.choices?.[0]?.message?.content || \"Sin respuesta\";\n" +
        p + "  await sock.sendMessage(m.key.remoteJid, {\n" +
        p + "    text: `\ud83e\udd16 *AI Response*\\n\\n${vars.ai_response}`\n" +
        p + "  });\n" +
        p + "} catch (aiErr) {\n" +
        p + "  await sock.sendMessage(m.key.remoteJid, {\n" +
        p + "    text: `\u274c Error en AI: ${aiErr?.message || \"Error desconocido\"}`\n" +
        p + "  });\n" +
        p + "}";

    case "set_variable":
      return p + "// \ud83d\udccc Asignar variable\n" +
        p + "vars." + (c.varName || "custom_var") + " = `" + replaceVariables(c.varValue || "", variables) + "`;";

    case "loop":
      return p + "// \ud83d\udd04 Loop: " + (c.count || 3) + " veces\n" +
        p + "for (let loop_i = 0; loop_i < " + (c.count || 3) + "; loop_i++) {\n" +
        p + "  vars.loop_index = loop_i + 1;\n" +
        p + "  // Los siguientes nodos se ejecutar\u00e1n en el loop\n" +
        p + "}";

    case "filter":
      return p + "// \ud83c\udff7\ufe0f Filtrar por tipo de chat\n" +
        p + "const chatType = m?.key?.remoteJid?.includes(\"g.us\") ? \"grupo\" : \"privado\";\n" +
        p + "if (chatType !== \"" + (c.chatType || "privado") + "\") {\n" +
        p + "  return await sock.sendMessage(m.key.remoteJid, {\n" +
        p + "    text: \"\u274c Este comando solo funciona en " + 
        (c.chatType === "grupo" ? "grupos" : "chats privados") + ".\"\n" +
        p + "  });\n" +
        p + "}";

    case "custom_code":
      return p + "// \ud83d\udd27 C\u00f3digo personalizado\n" +
        p + (c.code || "// Escribe aqu\u00ed tu c\u00f3digo JavaScript") + "\n" +
        (c.storeResult ? p + "vars.custom_result = eval(" + JSON.stringify(c.code || "") + ");\n" : "") +
        p + "";

    case "log":
      return p + "// \ud83d\udccb Log\n" +
        p + "console.log(\"[Plugin Log]\", `" + replaceVariables(c.message || "", variables) + "`);";

    case "economy_balance":
      return p + "// \ud83d\udcb0 Ver saldo\n" +
        p + "try {\n" +
        p + "  const fs = require(\"fs\");\n" +
        p + "  const dbPath = require(\"path\").join(process.cwd(), \"database\", \"usuarios.json\");\n" +
        p + "  const userData = JSON.parse(fs.readFileSync(dbPath, \"utf-8\") || \"{}\");\n" +
        p + "  const userKey = m?.key?.remoteJid || \"\";\n" +
        p + "  const coins = userData[userKey]?.coins || 0;\n" +
        p + "  const bank = userData[userKey]?.bank || 0;\n" +
        p + "  vars.saldo_actual = coins;\n" +
        p + "  vars.bank_actual = bank;\n" +
        p + "  await sock.sendMessage(m.key.remoteJid, {\n" +
        p + "    text: `\ud83d\udcb0 *Saldo*\\n\\n\ud83d\udc5b Efectivo: ${coins} monedas\\n\ud83c\udfe6 Banco: ${bank} monedas\\n\ud83d\udc8e Total: ${coins + bank} monedas`\n" +
        p + "  });\n" +
        p + "} catch (e) {\n" +
        p + "  await sock.sendMessage(m.key.remoteJid, { text: `\u274c Error al consultar saldo: ${e.message}` });\n" +
        p + "}";

    case "economy_add":
      return p + "// \u2795 Agregar " + (c.amount || 100) + " monedas\n" +
        p + "try {\n" +
        p + "  const fs = require(\"fs\");\n" +
        p + "  const dbPath = require(\"path\").join(process.cwd(), \"database\", \"usuarios.json\");\n" +
        p + "  let userData = {};\n" +
        p + "  try { userData = JSON.parse(fs.readFileSync(dbPath, \"utf-8\") || \"{}\"); } catch {}\n" +
        p + "  const userKey = m?.key?.remoteJid || \"\";\n" +
        p + "  if (!userData[userKey]) userData[userKey] = { coins: 0, bank: 0, xp: 0 };\n" +
        p + "  userData[userKey].coins = (userData[userKey].coins || 0) + " + (c.amount || 100) + ";\n" +
        p + "  fs.writeFileSync(dbPath, JSON.stringify(userData, null, 2));\n" +
        p + "  vars.nuevo_saldo = userData[userKey].coins;\n" +
        p + "  await sock.sendMessage(m.key.remoteJid, {\n" +
        p + "    text: `\u2705 *+" + (c.amount || 100) + " monedas agregadas*\\n\ud83d\udcb0 Nuevo saldo: ${userData[userKey].coins} monedas\\n\ud83d\udcdd Raz\u00f3n: " + (c.reason || "Recompensa") + "`\n" +
        p + "  });\n" +
        p + "} catch (e) {\n" +
        p + "  await sock.sendMessage(m.key.remoteJid, { text: `\u274c Error: ${e.message}` });\n" +
        p + "}";

    case "economy_remove":
      return p + "// \u2796 Quitar " + (c.amount || 50) + " monedas\n" +
        p + "try {\n" +
        p + "  const fs = require(\"fs\");\n" +
        p + "  const dbPath = require(\"path\").join(process.cwd(), \"database\", \"usuarios.json\");\n" +
        p + "  let userData = {};\n" +
        p + "  try { userData = JSON.parse(fs.readFileSync(dbPath, \"utf-8\") || \"{}\"); } catch {}\n" +
        p + "  const userKey = m?.key?.remoteJid || \"\";\n" +
        p + "  if (!userData[userKey]) userData[userKey] = { coins: 0 };\n" +
        p + "  if ((userData[userKey].coins || 0) < " + (c.amount || 50) + ") {\n" +
        p + "    return await sock.sendMessage(m.key.remoteJid, { text: `\u274c Saldo insuficiente. Tienes ${userData[userKey].coins || 0} monedas.` });\n" +
        p + "  }\n" +
        p + "  userData[userKey].coins = (userData[userKey].coins || 0) - " + (c.amount || 50) + ";\n" +
        p + "  fs.writeFileSync(dbPath, JSON.stringify(userData, null, 2));\n" +
        p + "  vars.nuevo_saldo = userData[userKey].coins;\n" +
        p + "  await sock.sendMessage(m.key.remoteJid, {\n" +
        p + "    text: `\u2705 *-" + (c.amount || 50) + " monedas quitadas*\\n\ud83d\udcb0 Nuevo saldo: ${userData[userKey].coins} monedas\\n\ud83d\udcdd Raz\u00f3n: " + (c.reason || "Compra") + "`\n" +
        p + "  });\n" +
        p + "} catch (e) {\n" +
        p + "  await sock.sendMessage(m.key.remoteJid, { text: `\u274c Error: ${e.message}` });\n" +
        p + "}";

    case "economy_transfer":
      return p + "// \ud83d\udcb8 Transferir " + (c.amount || 10) + " monedas\n" +
        p + "if (!\"" + replaceVariables(c.toUserId || "", variables) + "\") {\n" +
        p + "  return await sock.sendMessage(m.key.remoteJid, { text: \"\u274c Especifica un usuario destino.\" });\n" +
        p + "}\n" +
        p + "try {\n" +
        p + "  const fs = require(\"fs\");\n" +
        p + "  const dbPath = require(\"path\").join(process.cwd(), \"database\", \"usuarios.json\");\n" +
        p + "  let userData = {};\n" +
        p + "  try { userData = JSON.parse(fs.readFileSync(dbPath, \"utf-8\") || \"{}\"); } catch {}\n" +
        p + "  const senderKey = m?.key?.remoteJid || \"\";\n" +
        p + "  if (!userData[senderKey]) userData[senderKey] = { coins: 0 };\n" +
        p + "  if ((userData[senderKey].coins || 0) < " + (c.amount || 10) + ") {\n" +
        p + "    return await sock.sendMessage(m.key.remoteJid, { text: `\u274c Saldo insuficiente. Tienes ${userData[senderKey].coins || 0} monedas.` });\n" +
        p + "  }\n" +
        p + "  const toUser = \"" + replaceVariables(c.toUserId || "", variables) + "\";\n" +
        p + "  if (!userData[toUser]) userData[toUser] = { coins: 0 };\n" +
        p + "  userData[senderKey].coins -= " + (c.amount || 10) + ";\n" +
        p + "  userData[toUser].coins += " + (c.amount || 10) + ";\n" +
        p + "  fs.writeFileSync(dbPath, JSON.stringify(userData, null, 2));\n" +
        p + "  await sock.sendMessage(m.key.remoteJid, {\n" +
        p + "    text: `\u2705 *Transferencia exitosa*\\n\ud83d\udcb8 Monto: " + (c.amount || 10) + " monedas\\n\ud83d\udce4 De: " + replaceVariables(c.fromUserId || "{{usuario}}", variables) + "\\n\ud83d\udce5 Para: " + replaceVariables(c.toUserId || "", variables) + "\\n\ud83d\udcb0 Tu saldo: ${userData[senderKey].coins} monedas`\n" +
        p + "  });\n" +
        p + "} catch (e) {\n" +
        p + "  await sock.sendMessage(m.key.remoteJid, { text: `\u274c Error: ${e.message}` });\n" +
        p + "}";

    case "economy_shop":
      return p + "// \ud83d\uded2 Tienda\n" +
        p + "await sock.sendMessage(m.key.remoteJid, {\n" +
        p + "  text: `\ud83d\uded2 *Tienda*\\n\\n\ud83d\udce6 Producto: " + (c.itemName || "producto") + "\\n\ud83d\udcb5 Precio: " + (c.itemPrice || 100) + " monedas\\n\ud83d\udcdd " + replaceVariables(c.itemDescription || "", variables) + "`\n" +
        p + "});";

    case "economy_leaderboard":
      return p + "// \ud83c\udfc6 Ranking econ\u00f3mico\n" +
        p + "try {\n" +
        p + "  const fs = require(\"fs\");\n" +
        p + "  const dbPath = require(\"path\").join(process.cwd(), \"database\", \"usuarios.json\");\n" +
        p + "  let userData = {};\n" +
        p + "  try { userData = JSON.parse(fs.readFileSync(dbPath, \"utf-8\") || \"{}\"); } catch {}\n" +
        p + "  const entries = Object.entries(userData)\n" +
        p + "    .map(([id, d]) => ({ id, coins: (d.coins || 0) + (d.bank || 0) }))\n" +
        p + "    .sort((a, b) => b.coins - a.coins)\n" +
        p + "    .slice(0, " + (c.limit || 10) + ");\n" +
        p + "  let lb = `\ud83c\udfc6 *Ranking*\\n\\n`;\n" +
        p + "  entries.forEach((entry, i) => {\n" +
        p + "    const m = i === 0 ? \"\ud83e\udd47\" : i === 1 ? \"\ud83e\udd48\" : i === 2 ? \"\ud83e\udd49\" : `${i + 1}.`;\n" +
        p + "    lb += `${m} ${entry.id.slice(-6)} - ${entry.coins} \ud83d\udcb0\\n`;\n" +
        p + "  });\n" +
        p + "  await sock.sendMessage(m.key.remoteJid, { text: lb });\n" +
        p + "} catch (e) {\n" +
        p + "  await sock.sendMessage(m.key.remoteJid, { text: `\u274c Error: ${e.message}` });\n" +
        p + "}";

    case "db_query":
      return p + "// \ud83d\udd0d Consultar datos\n" +
        p + "try {\n" +
        p + "  const fs = require(\"fs\");\n" +
        p + "  const dbPath = require(\"path\").join(process.cwd(), \"database\", \"" + (c.table || "users") + ".json\");\n" +
        p + "  let data = {};\n" +
        p + "  try { data = JSON.parse(fs.readFileSync(dbPath, \"utf-8\") || \"{}\"); } catch {}\n" +
        p + "  vars.db_resultados = JSON.stringify(data).slice(0, 500);\n" +
        p + "  await sock.sendMessage(m.key.remoteJid, {\n" +
        p + "    text: `\ud83d\udd0d *Consulta: " + (c.table || "users") + "*\\n\ud83d\udcca Total: ${Object.keys(data).length} registros\\n\ud83d\udccb ` + JSON.stringify(data, null, 2).slice(0, 1000)\n" +
        p + "  });\n" +
        p + "} catch (e) {\n" +
        p + "  await sock.sendMessage(m.key.remoteJid, { text: `\u274c Error consultando DB: ${e.message}` });\n" +
        p + "}";

    case "db_insert":
      return p + "// \ud83d\udce5 Insertar registro\n" +
        p + "try {\n" +
        p + "  const fs = require(\"fs\");\n" +
        p + "  const dbDir = require(\"path\").join(process.cwd(), \"database\");\n" +
        p + "  if (!fs.existsSync(dbDir)) fs.mkdirSync(dbDir, { recursive: true });\n" +
        p + "  const dbPath = require(\"path\").join(dbDir, \"" + (c.table || "logs") + ".json\");\n" +
        p + "  let data = {};\n" +
        p + "  try { data = JSON.parse(fs.readFileSync(dbPath, \"utf-8\") || \"{}\"); } catch {}\n" +
        p + "  const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);\n" +
        p + "  data[id] = " + (c.data || "{ timestamp: new Date().toISOString() }") + ";\n" +
        p + "  fs.writeFileSync(dbPath, JSON.stringify(data, null, 2));\n" +
        p + "  vars.ultimo_id = id;\n" +
        p + "  await sock.sendMessage(m.key.remoteJid, { text: `\u2705 *Insertado*\\n\ud83d\udccb Tabla: " + (c.table || "logs") + "\\n\ud83d\udd11 ID: ${id}` });\n" +
        p + "} catch (e) {\n" +
        p + "  await sock.sendMessage(m.key.remoteJid, { text: `\u274c Error insertando: ${e.message}` });\n" +
        p + "}";

    case "db_update":
      return p + "// \ud83d\udd04 Actualizar datos\n" +
        p + "try {\n" +
        p + "  const fs = require(\"fs\");\n" +
        p + "  const dbPath = require(\"path\").join(process.cwd(), \"database\", \"" + (c.table || "users") + ".json\");\n" +
        p + "  let data = {};\n" +
        p + "  try { data = JSON.parse(fs.readFileSync(dbPath, \"utf-8\") || \"{}\"); } catch {}\n" +
        p + "  let count = 0;\n" +
        p + "  for (const key of Object.keys(data)) {\n" +
        p + "    data[key] = { ...data[key], updated_at: new Date().toISOString() };\n" +
        p + "    count++;\n" +
        p + "  }\n" +
        p + "  fs.writeFileSync(dbPath, JSON.stringify(data, null, 2));\n" +
        p + "  await sock.sendMessage(m.key.remoteJid, { text: `\u2705 *Actualizado*\\n\ud83d\udccb Tabla: " + (c.table || "users") + "\\n\ud83d\udd04 Registros: ${count}` });\n" +
        p + "} catch (e) {\n" +
        p + "  await sock.sendMessage(m.key.remoteJid, { text: `\u274c Error actualizando: ${e.message}` });\n" +
        p + "}";

    case "db_delete":
      return p + "// \ud83d\uddd1\ufe0f Eliminar registros\n" +
        p + "try {\n" +
        p + "  const fs = require(\"fs\");\n" +
        p + "  const dbPath = require(\"path\").join(process.cwd(), \"database\", \"" + (c.table || "logs") + ".json\");\n" +
        p + "  let data = {};\n" +
        p + "  try { data = JSON.parse(fs.readFileSync(dbPath, \"utf-8\") || \"{}\"); } catch {}\n" +
        p + "  const before = Object.keys(data).length;\n" +
        p + "  data = {};\n" +
        p + "  fs.writeFileSync(dbPath, JSON.stringify(data, null, 2));\n" +
        p + "  await sock.sendMessage(m.key.remoteJid, { text: `\u2705 *Eliminado*\\n\ud83d\udccb Tabla: " + (c.table || "logs") + "\\n\ud83d\uddd1\ufe0f Eliminados: ${before}` });\n" +
        p + "} catch (e) {\n" +
        p + "  await sock.sendMessage(m.key.remoteJid, { text: `\u274c Error eliminando: ${e.message}` });\n" +
        p + "}";

    case "db_get_user":
      return p + "// \ud83d\udc64 Obtener datos de usuario\n" +
        p + "try {\n" +
        p + "  const fs = require(\"fs\");\n" +
        p + "  const dbPath = require(\"path\").join(process.cwd(), \"database\", \"usuarios.json\");\n" +
        p + "  let userData = {};\n" +
        p + "  try { userData = JSON.parse(fs.readFileSync(dbPath, \"utf-8\") || \"{}\"); } catch {}\n" +
        p + "  const userKey = m?.key?.remoteJid || \"\";\n" +
        p + "  const info = userData[userKey] || { coins: 0, bank: 0, xp: 0, level: 1 };\n" +
        p + "  vars.user_coins = info.coins;\n" +
        p + "  vars.user_bank = info.bank;\n" +
        p + "  vars.user_xp = info.xp;\n" +
        p + "  vars.user_level = info.level;\n" +
        p + "  await sock.sendMessage(m.key.remoteJid, {\n" +
        p + "    text: `\ud83d\udc64 *Usuario*\\n\\n\ud83d\udc5b Monedas: ${info.coins}\\n\ud83c\udfe6 Banco: ${info.bank}\\n\u2b50 XP: ${info.xp}\\n\ud83d\udcca Nivel: ${info.level}`\n" +
        p + "  });\n" +
        p + "} catch (e) {\n" +
        p + "  await sock.sendMessage(m.key.remoteJid, { text: `\u274c Error: ${e.message}` });\n" +
        p + "}";

    case "db_get_group":
      return p + "// \ud83d\udc65 Obtener datos del grupo\n" +
        p + "try {\n" +
        p + "  const meta = await sock.groupMetadata(m.key.remoteJid);\n" +
        p + "  if (!meta) return;\n" +
        p + "  vars.grupo_nombre = meta.subject || \"\";\n" +
        p + "  vars.grupo_miembros = meta.participants?.length || 0;\n" +
        p + "  const admins = meta.participants?.filter(p => p.admin) || [];\n" +
        p + "  vars.grupo_admins = admins.length;\n" +
        p + "  await sock.sendMessage(m.key.remoteJid, {\n" +
        p + "    text: `\u2139\ufe0f *Grupo*\\n\\n\ud83d\udcdb Nombre: ${meta.subject || \"N/A\"}\\n\ud83d\udc65 Miembros: ${meta.participants?.length || 0}\\n\u2b50 Admins: ${admins.length}`\n" +
        p + "  });\n" +
        p + "} catch (e) {\n" +
        p + "  await sock.sendMessage(m.key.remoteJid, { text: `\u274c Error: ${e.message}` });\n" +
        p + "}";

    case "group_welcome":
      return p + "// \ud83d\udc4b Mensaje de bienvenida\n" +
        p + "await sock.sendMessage(m.key.remoteJid, {\n" +
        p + "  text: `" + replaceVariables(c.message || "\u00a1Bienvenido {{usuario}} al grupo! \ud83c\udf89", variables) + "`\n" +
        p + "});";

    case "group_goodbye":
      return p + "// \ud83d\udc4b Mensaje de despedida\n" +
        p + "await sock.sendMessage(m.key.remoteJid, {\n" +
        p + "  text: `" + replaceVariables(c.message || "{{usuario}} ha salido del grupo. \ud83d\udc4b", variables) + "`\n" +
        p + "});";

    case "group_mute":
      return p + "// \ud83d\udd07 Silenciar grupo\n" +
        p + "try {\n" +
        p + "  await sock.groupSettingUpdate(m.key.remoteJid, \"announcement\");\n" +
        p + "  await sock.sendMessage(m.key.remoteJid, {\n" +
        p + "    text: \"\ud83d\udd07 *Grupo silenciado*\\n\u26a0\ufe0f Solo admins pueden enviar mensajes.\"\n" +
        p + "  });\n" +
        p + "} catch (e) {\n" +
        p + "  await sock.sendMessage(m.key.remoteJid, { text: `\u274c Error: ${e.message}. \u00bfEres admin?` });\n" +
        p + "}";

    case "group_unmute":
      return p + "// \ud83d\udd0a Activar grupo\n" +
        p + "try {\n" +
        p + "  await sock.groupSettingUpdate(m.key.remoteJid, \"not_announcement\");\n" +
        p + "  await sock.sendMessage(m.key.remoteJid, {\n" +
        p + "    text: \"\ud83d\udd0a *Grupo activado*\\n\u2705 Todos pueden enviar mensajes.\"\n" +
        p + "  });\n" +
        p + "} catch (e) {\n" +
        p + "  await sock.sendMessage(m.key.remoteJid, { text: `\u274c Error: ${e.message}. \u00bfEres admin?` });\n" +
        p + "}";

    case "group_kick":
      return p + "// \ud83d\udc62 Expulsar usuario\n" +
        p + "try {\n" +
        p + "  const jid = \"" + replaceVariables(c.userId || "{{usuario}}", variables) + "\";\n" +
        p + "  const fullJid = jid.includes(\"@s.whatsapp.net\") ? jid : jid + \"@s.whatsapp.net\";\n" +
        p + "  await sock.groupParticipantsUpdate(m.key.remoteJid, [fullJid], \"remove\");\n" +
        p + "  await sock.sendMessage(m.key.remoteJid, {\n" +
        p + "    text: `\ud83d\udc62 *Usuario expulsado*\\n\ud83d\udc64 Usuario: ${jid}`\n" +
        p + "  });\n" +
        p + "} catch (e) {\n" +
        p + "  await sock.sendMessage(m.key.remoteJid, { text: `\u274c Error: ${e.message}. \u00bfEres admin?` });\n" +
        p + "}";

    case "group_promote":
      return p + "// \u2b50 Ascender a admin\n" +
        p + "try {\n" +
        p + "  const jid = \"" + replaceVariables(c.userId || "{{usuario}}", variables) + "\";\n" +
        p + "  const fullJid = jid.includes(\"@s.whatsapp.net\") ? jid : jid + \"@s.whatsapp.net\";\n" +
        p + "  await sock.groupParticipantsUpdate(m.key.remoteJid, [fullJid], \"promote\");\n" +
        p + "  await sock.sendMessage(m.key.remoteJid, {\n" +
        p + "    text: `\u2b50 *Usuario ascendido*\\n\ud83d\udc64 ${jid} ahora es admin.`\n" +
        p + "  });\n" +
        p + "} catch (e) {\n" +
        p + "  await sock.sendMessage(m.key.remoteJid, { text: `\u274c Error: ${e.message}. \u00bfEres admin?` });\n" +
        p + "}";

    case "group_demote":
      return p + "// \u2b07\ufe0f Descender admin\n" +
        p + "try {\n" +
        p + "  const jid = \"" + replaceVariables(c.userId || "{{usuario}}", variables) + "\";\n" +
        p + "  const fullJid = jid.includes(\"@s.whatsapp.net\") ? jid : jid + \"@s.whatsapp.net\";\n" +
        p + "  await sock.groupParticipantsUpdate(m.key.remoteJid, [fullJid], \"demote\");\n" +
        p + "  await sock.sendMessage(m.key.remoteJid, {\n" +
        p + "    text: `\u2b07\ufe0f *Usuario descendido*\\n\ud83d\udc64 ${jid} ya no es admin.`\n" +
        p + "  });\n" +
        p + "} catch (e) {\n" +
        p + "  await sock.sendMessage(m.key.remoteJid, { text: `\u274c Error: ${e.message}. \u00bfEres admin?` });\n" +
        p + "}";

    case "group_link":
      return p + "// \ud83d\udd17 Obtener link del grupo\n" +
        p + "try {\n" +
        p + "  const code = await sock.groupInviteCode(m.key.remoteJid);\n" +
        p + "  vars.grupo_link = `https://chat.whatsapp.com/${code}`;\n" +
        p + "  await sock.sendMessage(m.key.remoteJid, {\n" +
        p + "    text: `\ud83d\udd17 *Link del Grupo*\\n\\nhttps://chat.whatsapp.com/${code}`\n" +
        p + "  });\n" +
        p + "} catch (e) {\n" +
        p + "  await sock.sendMessage(m.key.remoteJid, { text: `\u274c Error: ${e.message}. \u00bfEres admin?` });\n" +
        p + "}";

    case "group_info":
      return p + "// \u2139\ufe0f Informaci\u00f3n del grupo\n" +
        p + "try {\n" +
        p + "  const meta = await sock.groupMetadata(m.key.remoteJid);\n" +
        p + "  if (!meta) return;\n" +
        p + "  const admins = meta.participants?.filter(p => p.admin) || [];\n" +
        p + "  vars.grupo_nombre = meta.subject || \"\";\n" +
        p + "  vars.grupo_desc = meta.desc || \"\";\n" +
        p + "  await sock.sendMessage(m.key.remoteJid, {\n" +
        p + "    text: `\u2139\ufe0f *Grupo*\\n\\n\ud83d\udcdb ${meta.subject || \"N/A\"}\\n\ud83d\udc65 Miembros: ${meta.participants?.length || 0}\\n\u2b50 Admins: ${admins.length}\\n\ud83d\udcdd ${(meta.desc || \"Sin descripci\u00f3n\").slice(0, 200)}`\n" +
        p + "  });\n" +
        p + "} catch (e) {\n" +
        p + "  await sock.sendMessage(m.key.remoteJid, { text: `\u274c Error: ${e.message}` });\n" +
        p + "}";

    default:
      return p + "// Nodo desconocido: " + node.type + "\n" +
        p + "console.log(\"[Plugin] Nodo no soportado:\", \"" + node.type + "\");";
  }
}

function replaceVariables(template: string, variables: Record<string, string>): string {
  let result = template;
  for (const [key, val] of Object.entries(variables)) {
    result = result.replace(new RegExp(`\\{\\{${key}\\}\\}`, "g"), val);
  }
  const stdVars: Record<string, string> = {
    "usuario": "${vars.usuario}",
    "nombre": "${vars.nombre}",
    "numero": "${vars.numero}",
    "mensaje": "${vars.mensaje}",
    "grupo": "${vars.grupo}",
    "fecha": "${vars.fecha}",
    "hora": "${vars.hora}",
    "prefijo": "${vars.prefijo}",
    "respuesta_api": "${vars.respuesta_api || ''}",
    "api_error": "${vars.api_error || ''}",
    "ai_response": "${vars.ai_response || ''}",
    "loop_index": "${vars.loop_index || 1}",
  };
  for (const [key, val] of Object.entries(stdVars)) {
    result = result.replace(new RegExp(`\\{\\{${key}\\}\\}`, "g"), val);
  }
  return result;
}

const OPENROUTER_API = "https://vimax-ia.p.jo3.org/v1/chat/completions";
const MODEL = "gemini-3.6-flash";

export interface AiGeneratedCommand {
  name: string;
  aliases: string[];
  description: string;
  category: string;
  code: string;
  filePath: string;
}

export async function generateCommandWithAI(
  prompt: string,
  apiKey: string,
  commandsDir: string,
): Promise<AiGeneratedCommand | null> {
  try {
    const aiResponse = await callOpenRouter(prompt, apiKey);
    if (!aiResponse) return null;

    const parsed = parseAiResponse(aiResponse, prompt);
    if (!parsed) return null;

    const pluginsDir = path.join(commandsDir, "plugins");
    if (!fs.existsSync(pluginsDir)) {
      fs.mkdirSync(pluginsDir, { recursive: true });
    }

    const fileName = `${parsed.name}.ts`;
    const filePath = path.join(pluginsDir, fileName);
    fs.writeFileSync(filePath, parsed.code, "utf-8");

    console.log(`[AI Command] Generated: ${fileName}`);

    return {
      name: parsed.name,
      aliases: parsed.aliases,
      description: parsed.description,
      category: "plugins",
      code: parsed.code,
      filePath,
    };
  } catch (err) {
    console.error("[AI Command] Error generating command:", err);
    return null;
  }
}

async function callOpenRouter(
  prompt: string,
  apiKey: string,
): Promise<string | null> {
  const systemPrompt = `Eres un generador de comandos para un bot de WhatsApp llamado "Asta Bot". 
Genera ÚNICAMENTE el código TypeScript del comando, sin explicaciones ni markdown.

El comando debe seguir esta estructura EXACTA:


const command: Command = {
  name: "nombre_comando",
  aliases: ["alias1", "alias2"],
  description: "Descripción corta del comando",
  execute: async (ctx) => {
    // ctx.sock - WASocket para enviar mensajes
    // ctx.chatId - ID del chat
    // ctx.sender - JID del remitente
    // ctx.args - string[] argumentos
    // ctx.reply(text) - función para responder
    // ctx.isOwner - boolean
    // ctx.isGroup - boolean
    // ctx.fullText - texto completo del comando
    // ctx.usedPrefix - prefijo usado
    try {
      // Tu lógica aquí
      await ctx.reply("Respuesta del comando");
    } catch (err) {
      await ctx.reply("❌ Error: " + (err instanceof Error ? err.message : "desconocido"));
    }
  },
};

export default command;

REGLAS IMPORTANTES:
1. El nombre SOLO minúsculas, números y guión bajo
2. La descripción debe ser corta y clara (máx 50 caracteres)
3. Usa try/catch para manejar errores
4. Puedes usar fetch() para APIs externas (está disponible globalmente)
5. NO uses imports adicionales que no sean de la biblioteca estándar
6. La categoría se asigna automáticamente como "plugins"
7. No incluyas bloques de código markdown (\`\`\`) en la respuesta
8. Responde ÚNICAMENTE con el código TypeScript`;

  try {
    const resp = await fetch(OPENROUTER_API, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${apiKey}`,
        "HTTP-Referer": "https://github.com/asta-bot",
        "X-Title": "Asta Bot Command Generator",
      },
      body: JSON.stringify({
        model: MODEL,
        messages: [
          { role: "system", content: systemPrompt },
          {
            role: "user",
            content: `Genera un comando que haga lo siguiente:\n${prompt}`,
          },
        ],
        temperature: 0.3,
        max_tokens: 2000,
      }),
    });

    if (!resp.ok) {
      const errText = await resp.text();
      console.error("[AI Command] API error:", resp.status, errText);
      return null;
    }

    const data: any = await resp.json();
    const content = data?.choices?.[0]?.message?.content;
    if (!content) {
      console.error("[AI Command] Empty response from API");
      return null;
    }

    return content;
  } catch (err) {
    console.error("[AI Command] Network error:", err);
    return null;
  }
}

function parseAiResponse(
  response: string,
  originalPrompt: string,
): { name: string; aliases: string[]; description: string; code: string } | null {
  try {
    let cleanCode = response
      .replace(/```typescript\n?/gi, "")
      .replace(/```ts\n?/gi, "")
      .replace(/```\n?/gi, "")
      .trim();

    const nameMatch = cleanCode.match(/name:\s*["']([^"']+)["']/);
    const name = nameMatch?.[1] || sanitizeName(originalPrompt);

    const aliasesMatch = cleanCode.match(/aliases:\s*\[([^\]]*)\]/);
    const aliases: string[] = [];
    if (aliasesMatch) {
      const raw = aliasesMatch[1];
      const matches = raw.match(/["']([^"']+)["']/g);
      if (matches) {
        matches.forEach((m) => aliases.push(m.replace(/["']/g, "")));
      }
    }

    const descMatch = cleanCode.match(/description:\s*["']([^"']+)["']/);
    const description = descMatch?.[1] || "Comando generado por IA";

    return { name, aliases, description, code: cleanCode };
  } catch (err) {
    console.error("[AI Command] Parse error:", err);
    return null;
  }
}

function sanitizeName(prompt: string): string {
  const words = prompt.toLowerCase().split(/\s+/).slice(0, 3);
  const clean = words
    .map((w) => w.replace(/[^a-z0-9]/g, ""))
    .filter((w) => w.length > 0);
  return clean.join("_") || "ai_command";
}

