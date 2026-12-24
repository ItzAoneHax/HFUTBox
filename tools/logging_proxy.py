"""记录型 HTTP(S) 代理：只记录目标主机与路径，正常转发流量。
用于观察 App 真实连接的服务器。"""
import asyncio, os, sys

LOG = open(os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'proxy_log.txt'), 'a', encoding='utf-8')

def log(msg):
    LOG.write(msg + '\n'); LOG.flush()
    print(msg, flush=True)

async def pipe(reader, writer):
    try:
        while True:
            data = await reader.read(65536)
            if not data: break
            writer.write(data)
            await writer.drain()
    except Exception:
        pass
    finally:
        try: writer.close()
        except Exception: pass

async def handle(client_r, client_w):
    try:
        line = await asyncio.wait_for(client_r.readline(), timeout=30)
        if not line:
            client_w.close(); return
        head = line.decode('latin1').strip()
        headers = {}
        while True:
            h = await client_r.readline()
            if not h or h in (b'\r\n', b'\n'): break
            k, _, v = h.decode('latin1').partition(':')
            headers[k.strip().lower()] = v.strip()
        if head.upper().startswith('CONNECT'):
            target = head.split()[1]
            log(f'[CONNECT] {target}')
            host, _, port = target.partition(':')
            try:
                srv_r, srv_w = await asyncio.wait_for(
                    asyncio.open_connection(host, int(port or 443)), timeout=10)
            except Exception as e:
                log(f'  !! connect failed: {e}')
                client_w.write(b'HTTP/1.1 502 Bad Gateway\r\n\r\n')
                await client_w.drain(); client_w.close(); return
            client_w.write(b'HTTP/1.1 200 Connection Established\r\n\r\n')
            await client_w.drain()
            await asyncio.gather(pipe(client_r, srv_w), pipe(srv_r, client_w))
        else:
            # 明文 HTTP：完整记录请求行
            host = headers.get('host', '?')
            log(f'[HTTP] {head}  host={host}')
            srv_r, srv_w = await asyncio.open_connection(host, 80)
            srv_w.write(line + b'\r\n')
            for k, v in headers.items():
                srv_w.write(f'{k}: {v}\r\n'.encode('latin1'))
            srv_w.write(b'\r\n')
            await srv_w.drain()
            await asyncio.gather(pipe(client_r, srv_w), pipe(srv_r, client_w))
    except Exception as e:
        log(f'!! handler: {e}')
        try: client_w.close()
        except Exception: pass

async def main():
    server = await asyncio.start_server(handle, '0.0.0.0', 8888)
    log('=== proxy listening on 8888 ===')
    async with server:
        await server.serve_forever()

asyncio.run(main())
