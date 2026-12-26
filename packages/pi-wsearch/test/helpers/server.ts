import { createServer, type Server } from 'node:http';

export interface TestServer {
	port: () => number;
	close: () => Promise<void>;
}

export async function startTestServer(): Promise<TestServer> {
	const server: Server = createServer((req, res) => {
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
			// hangs; for mid-flight abort tests.
			const t = setTimeout(() => {
				if (!res.writableEnded) res.end('<html><body><h1>slow</h1></body></html>');
			}, 15_000);
			res.setHeader('content-type', 'text/html');
			res.on('close', () => clearTimeout(t));
		} else if (u.pathname === '/big') {
			let html = '<!doctype html><html><head><title>Big</title></head><body>';
			for (let i = 0; i < 12; i++)
				html += `<h2>Section ${i}</h2><p>${Array.from({ length: 60 }, (_, j) => `word${i}_${j} `.repeat(10)).join('')}</p>`;
			html += '</body></html>';
			res.setHeader('content-type', 'text/html');
			res.end(html);
		} else if (u.pathname === '/redirect-internal') {
			// hostile redirect to loopback: the HOP must be rejected.
			res.statusCode = 302;
			res.setHeader('location', `http://127.0.0.1:${port()}/docs`);
			res.end();
		} else if (u.pathname === '/redirect-loop') {
			// self-redirect: the hop cap must bound it.
			res.statusCode = 302;
			res.setHeader('location', `/redirect-loop`);
			res.end();
		} else if (u.pathname === '/bare-404') {
			res.statusCode = 404;
			res.end('nope');
		} else if (u.pathname === '/bare-429') {
			res.statusCode = 429;
			res.end('slow down');
		} else if (u.pathname === '/archived-docs') {
			res.setHeader('content-type', 'text/html');
			res.end(
				`<!doctype html><html><head><title>Old Docs</title></head><body><h1>Wayback Copy</h1>` +
					`<p>archived body text worth reading, kept long enough to pass the local quality floor.</p>` +
					`<p>${'Archived prose paragraph for the resurrection path. '.repeat(6)}</p></body></html>`,
			);
		} else if (u.pathname === '/etagged') {
			const etag = '"v1"';
			if (req.headers['if-none-match'] === etag) {
				res.statusCode = 304;
				res.end();
			} else {
				res.setHeader('etag', etag);
				res.setHeader('content-type', 'text/html');
				res.end(
					'<!doctype html><html><head><title>Tagged</title></head><body><h1>Tagged Page</h1><p>fresh body text worth reading</p></body></html>',
				);
			}
		} else if (u.pathname === '/huge-body') {
			res.setHeader('content-type', 'text/html');
			res.end('<!doctype html><html><body><p>' + 'x'.repeat(6 * 1024 * 1024) + '</p></body></html>');
		} else if (u.pathname === '/walled') {
			res.statusCode = 403;
			res.setHeader('content-type', 'text/html');
			res.end('nope');
		} else if (u.pathname === '/botwall') {
			const ua = String(req.headers['user-agent'] ?? '');
			if (ua.startsWith('curl/')) {
				res.statusCode = 403;
				res.setHeader('content-type', 'text/html');
				res.end('Checking your browser before accessing. captcha challenge');
			} else {
				res.setHeader('content-type', 'text/html');
				res.end(
					'<!doctype html><html><head><title>Botwall</title></head><body><h1>Botwall Page</h1><p>real body text worth reading</p></body></html>',
				);
			}
		} else {
			res.statusCode = 404;
			res.setHeader('content-type', 'text/html');
			res.end('not found');
		}
	});
	const port = () => (server.address() as { port: number }).port;
	await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
	return {
		port,
		close: async () => {
			server.closeAllConnections();
			await new Promise<void>((r) => server.close(() => r()));
		},
	};
}
