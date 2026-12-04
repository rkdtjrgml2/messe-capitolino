# Messe Capitolino MCP 서버

Claude, ChatGPT, Gemini에서 연결하는 원격 MCP 서버. Supabase Edge Function 한 개.

- 주소 (배포 후): https://cjlzuojkuzsqgvvymxaq.supabase.co/functions/v1/messe-mcp
- 방식: MCP Streamable HTTP, 상태 없음, JSON 응답
- 1단계 도구 (로그인 없음, 읽기만): search_companies, get_company, search_products, list_fairs, get_venue_info, search, fetch (search와 fetch는 ChatGPT 호환용)
- 공개 열만 고름. 사업자번호, 만든 사람, 바이어와 투자자 내부 프로필, 개인 연락처는 내보내지 않음
- 환경값: MESSE_PUBLIC_KEY (사이트와 같은 공개 키 sb_publishable_...). 없으면 SUPABASE_ANON_KEY 사용
- 배포: Supabase 대시보드 Edge Functions에서 messe-mcp 이름으로 index.ts 붙여넣고 Verify JWT 끔. 또는 `supabase functions deploy messe-mcp --no-verify-jwt`
- 2단계부터는 Supabase OAuth 2.1 서버로 로그인한 사용자의 토큰을 그대로 DB에 넘겨 기존 RLS가 권한을 지킴

설계안: 프로젝트 파일 3d-global-expo/06_MCP/MesseCapitolino_MCP_설계안_v1_20261201.md
