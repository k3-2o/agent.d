import { createServer, type Server } from 'node:http';

export interface TestServer {
	port: () => number;
	close: () => Promise<void>;
}

export async function startTestServer(): Promise<TestServer> {
	let server: Server;
	const port = () => (server.address() as { port: number }).port;
	server = createServer((req, res) => {
		const u = new URL(req.url ?? '/', 'http://localhost');
		if (u.pathname === '/docs') {
			res.setHeader('content-type', 'text/html');
			res.end(
				`<!doctype html><html><head><title>Test Docs</title></head><body>
         <nav>nav junk nav junk nav junk</nav>
         <h1>Reciprocal Rank Fusion</h1>
         <p>RRF combines ranked lists from multiple retrieval systems by reciprocal rank scoring.</p>
         <h2>Formula</h2>
         <p>score(d) = sum over systems of 1/(k + rank).</p>
         <script>document.title = 'evil';</script>
         <style>.x{display:none}</style>
         <h2>Application</h2><p>Used in hybrid search fusion pipelines for coding agents.</p>
         </body></html>`,
			);
		} else if (u.pathname === '/thin') {
			res.setHeader('content-type', 'text/html');
			res.end('<html><body><h1>x</h1><p>minimum content to read</p></body></html>');
		} else if (u.pathname === '/slow') {
			// hangs until the abort (or 15s) kills it; used to test mid-flight abort
			const t = setTimeout(() => {
				if (!res.writableEnded) res.end('<html><body><h1>slow</h1></body></html>');
			}, 15_000);
			res.setHeader('content-type', 'text/html');
			res.on('close', () => clearTimeout(t));
		} else if (u.pathname === '/big') {
			// 12 sections x ~3KB each: exceeds the composed 12KB cap, so the
			// joined text must be marked truncated (never silently cut)
			let html = '<!doctype html><html><head><title>Big</title></head><body>';
			for (let i = 0; i < 12; i++)
				html += `<h2>Section ${i}</h2><p>${Array.from({ length: 60 }, (_, j) => `word${i}_${j} `.repeat(10)).join('')}</p>`;
			html += '</body></html>';
			res.setHeader('content-type', 'text/html');
			res.end(html);
		} else if (u.pathname === '/redirect-internal') {
			// hostile redirect: aims the client at its own loopback. The SSRF gate
			// must reject the HOP (never serve the internal body).
			res.statusCode = 302;
			res.setHeader('location', `http://127.0.0.1:${port()}/docs`);
			res.end();
		} else if (u.pathname === '/redirect-loop') {
			// self-redirect: the manual follow must cap out, not loop forever
			res.statusCode = 302;
			res.setHeader('location', `/redirect-loop`);
			res.end();
		} else {
			res.statusCode = 404;
			res.setHeader('content-type', 'text/html');
			res.end('not found');
		}
	});
	await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
	return {
		port,
		close: async () => {
			server.closeAllConnections();
			await new Promise<void>((r) => server.close(() => r()));
		},
	};
}
