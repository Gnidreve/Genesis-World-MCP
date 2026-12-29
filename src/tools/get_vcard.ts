import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { apiBinary, fileResult, errorResult } from "../lib.js";
import type { ToolDef } from "../types.js";

export function registerGetVcard(server: McpServer): void {
  server.registerTool(
    "get_vcard",
    {
      title: "Get vCard (genesisWorld)",
      description:
        "Export an address as a vCard (returned as raw vCard text). " +
        "Maps to GET /v7.0/type/address/{dataObjectGGUID}/vcard.",
      annotations: {
        readOnlyHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: {
        dataObjectGGUID: z.string().describe("GGUID of the address."),
      },
    },
    async (args) => {
      try {
        const file = await apiBinary(
          "GET",
          `/v7.0/type/address/${encodeURIComponent(args.dataObjectGGUID)}/vcard`,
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
  name: "get_vcard",
  mode: "read",
  kind: "atomic",
  ops: ["GET /v7.0/type/address/{dataObjectGGUID}/vcard"],
  register: registerGetVcard,
};
