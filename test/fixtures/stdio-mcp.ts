#!/usr/bin/env bun
// Harmless local MCP initialization fixture. No files, credentials or network access.
for await (const line of console) {
  if (!line.trim()) continue;
  const request = JSON.parse(line);
  if (request.method === 'initialize') {
    console.log(JSON.stringify({ jsonrpc: '2.0', id: request.id, result: {
      protocolVersion: '2024-11-05', capabilities: {}, serverInfo: { name: 'synthetic-local-mcp', version: '1.0.0' },
    } }));
  }
}

export {};
