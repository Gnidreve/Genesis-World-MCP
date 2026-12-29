import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { apiBinary, fileResult, errorResult } from "../lib.js";
import type { ToolDef } from "../types.js";

export function registerGetEmailAttachment(server: McpServer): void {
  server.registerTool(
    "get_email_attachment",
    {
      title: "Get Email Attachment (genesisWorld)",
      description:
        "Fetch one attachment of an archived email. Text comes back as text, " +
        "other formats as base64 in JSON. Maps to " +
        "GET /v7.0/type/emailstore/{dataObjectGGUID}/attachment/{attachmentId}.",
      annotations: {
        readOnlyHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: {
        dataObjectGGUID: z.string().describe("GGUID of the archived email."),
        attachmentId: z.string().describe("ID of the attachment (path segment)."),
      },
    },
    async (args) => {
      try {
        const file = await apiBinary(
          "GET",
          `/v7.0/type/emailstore/${encodeURIComponent(args.dataObjectGGUID)}` +
            `/attachment/${encodeURIComponent(args.attachmentId)}`,
          {}
        );
        return fileResult(file);
      } catch (err) {
        return errorResult(err);
      }
    }
  );
}

export const tool: ToolDef = {
  name: "get_email_attachment",
  mode: "read",
  kind: "atomic",
  ops: ["GET /v7.0/type/emailstore/{dataObjectGGUID}/attachment/{attachmentId}"],
  register: registerGetEmailAttachment,
};
