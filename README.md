# CYBER REPO RADAR

Radar web público para descubrir **repositorios recientes de GitHub sobre ciberseguridad**: pentesting, OSINT, threat intelligence, análisis de malware, ingeniería inversa, forense digital, blue team, red team, bug bounty, seguridad cloud, seguridad web y seguridad de IA.

- **Datos reales**: todo sale de la [GitHub REST Search API](https://docs.github.com/rest/search/search#search-repositories). No se inventan repositorios, métricas ni fechas, y no se hace scraping de HTML.
- **Sitio estático**: React + TypeScript + Tailwind CSS. Sin backend, sin base de datos y sin login.
- **Actualización automática** cada ~3 horas con GitHub Actions, y despliegue en GitHub Pages.
- **Bilingüe con URLs propias**: inglés en `/` y español en `/es/`, cada una con su título, descripción y `hreflang`. Quien tiene el navegador en español entra directo a `/es/`.
- **Portada prerenderizada**: en cada build, `/` y `/es/` incluyen en el HTML el H1, la introducción, el aviso de seguridad y la primera página de "Populares" de esa misma sincronización (ya filtrada). El navegador reutiliza ese HTML sin volver a dibujarlo (*hydration*), así que no hay saltos. Si faltan los datos, el build falla en lugar de publicar una portada vacía.
- **Páginas de categoría** (prueba): `/osint/`, `/es/osint/`, `/pentesting/` y `/es/pentesting/`, con URL reales, sus propios title, meta, H1, introducción, canonical y hreflang, y los 24 repos con más estrellas de esa categoría dentro de "Populares" en el HTML inicial (`popular-osint.json`, `popular-pentesting.json`). Los textos están en `src/lib/pages.ts`; si una categoría no tiene repos en "Populares", el build falla. Quitar la categoría lleva a la portada con la misma vista.
- **Carga rápida**: "Populares" es la pestaña por defecto y su primera página viene en el HTML (`popular.json`); los últimos 7 días (`recent.json`) y el dataset completo llegan en segundo plano. Los enlaces antiguos sin `tab` (por ejemplo `#/?cat=osint` o `#/repo/dueño/nombre`) siguen abriendo "Últimos 7 días", como antes.
- **Traducción gratuita** de descripciones al español con la API integrada de Chrome (en el dispositivo, sin costo ni claves).
- **Privacidad**: sin cookies propias. Las visitas se miden con Cloudflare Web Analytics, que no usa cookies. Los favoritos se guardan en `localStorage`.

> ⚠️ **Cobertura no exhaustiva.** El radar ejecuta un conjunto fijo de búsquedas (`config/queries.json`). GitHub devuelve como máximo 1000 resultados por búsqueda, los resultados varían entre ejecuciones y pueden quedar fuera repositorios sin topics o descripciones relevantes. La clasificación es automática y puede equivocarse.

> 🛡️ **Seguridad.** El pipeline solo lee **metadatos** públicos. **Nunca clona, descarga, instala ni ejecuta** código de los repositorios descubiertos. Listar un repositorio no significa respaldarlo.

---

## Índice

1. [Funcionalidades](#funcionalidades)
2. [Arquitectura](#arquitectura)
3. [Instalación y desarrollo](#instalación-y-desarrollo)
4. [Pruebas](#pruebas)
5. [Datos: búsquedas, clasificación y calidad](#datos-búsquedas-clasificación-y-calidad)
6. [Despliegue en GitHub Pages con `radar.esgeeks.com`](#despliegue-en-github-pages-con-radaresgeekscom)
7. [Despliegue alternativo por FTP (opcional)](#despliegue-alternativo-por-ftp-opcional)
8. [Publicidad (AdSense)](#publicidad-adsense)
9. [Analítica de visitas](#analítica-de-visitas)
10. [Reseñas de EsGeeks](#reseñas-de-esgeeks)
11. [Límites de la API y manejo de errores](#límites-de-la-api-y-manejo-de-errores)
12. [Mantenimiento](#mantenimiento)

---

## Funcionalidades

| Funcionalidad | Detalle |
|---|---|
| Pestañas | **Nuevos 24h**, **Últimos 7 días**, **Últimos 30 días** (por fecha de creación); **Populares** (más estrellas entre los creados en los últimos 90 días, mínimo 5 ★, de cuentas verificadas con 90 días o más y sin el patrón de 50–99 ★ con 0 forks); **Actualizados recientemente** (push en los últimos 7 días, sin importar cuándo se crearon); **Favoritos** |
| Filtros | Categoría, lenguaje, estrellas mínimas, fecha (de creación o de última actividad) y orden |
| Búsqueda | Por nombre, propietario, descripción y topics; ignora acentos y mayúsculas. Atajo: tecla `/` |
| Tarjetas | Nombre, propietario, descripción, lenguaje, ★, forks, topics, categorías, fecha de creación y último push, por separado |
| Detalle | Todos los campos, más licencia, issues abiertos, *metadata updated*, *first seen* y la fecha de las métricas |
| Fechas | **Creado**: cuándo se creó en GitHub. **Último push**: actividad real. **Metadatos actualizados**: cambios de estrellas, descripción, etc. **Detectado**: cuándo lo vio el radar por primera vez |
| Sincronización | Indicador de la última sincronización; avisos de datos desactualizados (>6 h y >24 h) y de sincronización parcial |
| Estados | Carga (skeleton), error con reintento, resultados vacíos con sugerencias |
| Advertencias | Insignia **PoC / exploit** y aviso de seguridad permanente |
| URLs compartibles | Los filtros y la vista de detalle viven en el hash: `#/repo/owner/name?tab=popular&cat=osint` |
| Accesibilidad | Pestañas con teclado, `<dialog>` nativo para el detalle, foco visible, etiquetas ARIA, `prefers-reduced-motion` |
| Modo demo | `#/?demo=1` carga un dataset **ficticio**, con una franja visible y los enlaces desactivados |
| Idiomas | `/` en inglés y `/es/` en español, con `hreflang` y sitemap con alternativas. El selector EN/ES cambia de URL y conserva los filtros |
| Traducción | En la interfaz en español y en Chrome 138+, el botón **Traducir descripciones** traduce en el propio dispositivo (gratis y privado). En otros navegadores se muestra el texto original |

## Arquitectura

```
config/
  queries.json        ← búsquedas de la Search API (edítalas como tus "dorks")
  categories.json     ← reglas de clasificación (señales fuertes y débiles)
  blocklist.json      ← filtros anti-spam (propietarios, repos, patrones)
  brands.json         ← marcas y sus cuentas oficiales de GitHub (regla R2)
  content-rules.json  ← contenido que no se lista (reglas R3–R7)
  allowlist.json      ← excepciones manuales para falsos positivos
  reviews.json        ← reseñas de EsGeeks (insignia + enlace)
scripts/
  fetch-repos.ts      ← pipeline: API → normalizar → deduplicar → filtrar → clasificar → JSON
  lib/github.ts       ← cliente de la Search API con manejo de 403/429/5xx/red
  make-demo.ts        ← genera public/data/demo.json (ficticio)
  seo-files.ts        ← genera robots.txt y sitemap.xml después del build
src/
  lib/                ← lógica pura compartida (normalize, classify, quality, filters, pipeline…)
  components/         ← interfaz (RepoCard, RepoDetail, FilterPanel, Tabs…)
  hooks/              ← estado en la URL, favoritos, carga del dataset
  i18n/               ← textos en inglés (original) y español
es/index.html         ← página en español (título, descripción y canonical propios)
public/data/
  demo.json           ← dataset ficticio (versionado)
  repos.json          ← dataset real completo (lo genera Actions; NO se versiona)
  recent.json         ← últimos 7 días, para la primera carga (lo genera Actions; NO se versiona)
  popular.json        ← primera página de "Populares" (24 repos); el build prerenderiza la portada con ella (NO se versiona)
  popular-osint.json  ← lo mismo para /osint/ (y popular-pentesting.json para /pentesting/)
.github/workflows/
  update-and-deploy.yml  ← cada 3 h: test → fetch → build → GitHub Pages (+ FTP opcional)
  ci.yml                 ← tests + build en PRs y ramas
```

**Flujo de datos:**

```
GitHub Actions (cron cada 3 h, GITHUB_TOKEN)
   └─ scripts/fetch-repos.ts
        ├─ ~39 búsquedas de la Search API (≈55 peticiones, con pausas de 2,2 s)
        ├─ normaliza, deduplica por id, filtra spam y clasifica
        ├─ conserva "firstSeen" leyendo el repos.json publicado actualmente
        └─ escribe public/data/repos.json
   └─ vite build → dist/ → GitHub Pages
Navegador → descarga data/repos.json (estático) → filtra y ordena en el cliente
```

El token **solo existe dentro de GitHub Actions**. El navegador nunca habla con la API de GitHub: solo descarga un JSON estático.

## Instalación y desarrollo

Requisitos: **Node.js 22** o superior y npm.

```bash
npm ci
```

```bash
npm run dev
```

Si todavía no generaste datos reales, en desarrollo se carga automáticamente el **dataset ficticio**, con su franja de aviso.

Para generar datos reales en local: sin token, la API permite 10 búsquedas por minuto y la sincronización completa tarda ~6 min.

```bash
npm run fetch-data
```

Con un token personal de solo lectura es más rápido. Nunca lo subas al repositorio:

```bash
GITHUB_TOKEN=tu_token npm run fetch-data
```

Para probar rápido con solo las primeras búsquedas:

```bash
MAX_QUERIES=3 npm run fetch-data
```

Build de producción y vista previa. El build prerenderiza la portada con `public/data/popular.json`, así que antes hay que ejecutar `npm run fetch-data`; sin esos datos falla a propósito:

```bash
npm run build
```

Para compilar sin datos reales (como hace el CI en los pull requests), prerenderiza con el dataset ficticio. Ese build no debe publicarse:

```bash
PRERENDER_DEMO=1 npm run build
```

```bash
npm run preview
```

Otros comandos:

| Comando | Qué hace |
|---|---|
| `npm run typecheck` | Comprobación de tipos con TypeScript |
| `npm run make-demo` | Regenera `public/data/demo.json` |
| `npm run test:watch` | Pruebas en modo watch |

## Pruebas

```bash
npm test
```

Cubren con Vitest:

- **Normalización**: limpieza de texto (caracteres de control y bidi), topics, licencias, URLs construidas solo hacia `github.com` y fechas.
- **Clasificación**: señales fuertes y débiles, el texto del autor por encima de un topic suelto, orden por evidencia, descarte de repos fuera de tema solo con evidencia, detección de PoC y de seguridad de IA.
- **Calidad**: forks, archivados, spam y listas de bloqueo, sin falsos positivos en herramientas legítimas.
- **Filtros y orden**: pestañas, categoría, lenguaje, estrellas, fecha de creación frente a última actividad, búsqueda y todos los órdenes.
- **Pipeline**: deduplicación, conservación de `firstSeen`, retención temporal, reseñas y límite de tamaño.
- **Consultas**: expansión de fechas, validación del archivo y presupuesto de peticiones.
- **Cliente de la API**: `Retry-After`, `X-RateLimit-Reset`, backoff en 403 secundarios, errores 5xx y de red, 422 sin reintento.
- **URL, i18n y demo**: ida y vuelta del estado en la URL, detección de idioma, mismas claves en EN/ES y dataset demo identificable como ficticio.

## Datos: búsquedas, clasificación y calidad

### Búsquedas (`config/queries.json`)

Cada entrada es una búsqueda de la Search API con la [sintaxis de GitHub](https://docs.github.com/search-github/searching-on-github/searching-for-repositories). Equivalencias con búsquedas tipo Google:

| Google | GitHub Search API |
|---|---|
| `site:github.com` | (implícito: solo devuelve repositorios) |
| `after:2026-10-01` | `created:>=2026-10-01` o `pushed:>=2026-10-01` |
| `"autonomous pentest"` | `"autonomous pentest" in:name,description,readme` |
| `A OR B` | `A OR B` (máximo 5 operadores) |
| — | `topic:osint`, `stars:>=20`, `language:go`, `fork:false` |

Marcadores de fecha relativos: `{{created:30}}` → `created:>=<hace 30 días>` y `{{pushed:3}}` → `pushed:>=<hace 3 días>`.

```json
{ "id": "mi-busqueda", "category": "ai-security", "q": "\"computer use\" pentest in:name,description,readme {{created:60}}", "sort": "stars", "pages": 1, "trust": true }
```

- `pages`: entre 1 y 10, con 100 resultados por página. Mantén el total por debajo de ~80 peticiones; una prueba lo verifica.
- `trust: true`: permite que coincidencias solo en el README cuenten para la categoría.

### Clasificación (`config/categories.json`)

Cada categoría tiene señales **fuertes** (`topics`, `keywords`), que la describen sin ambigüedad (`osint`, `malware-analysis`), y **débiles** (`weakTopics`, `weakKeywords`), que son generales o compartidas con otras áreas (`cybersecurity`, `security`, `recon`, `sandbox`, `iam`, `exploit`).

| Señal | Puntos |
|---|---|
| Topic fuerte | 3 (+1 por cada topic fuerte adicional, máximo +2) |
| Topic débil | 1 (máximo 2) |
| Frase fuerte en el nombre / en la descripción | 3 / 2 |
| Frase débil en el nombre / en la descripción | 1 / 1 |
| Búsqueda de confianza (`trust`, coincidencia en el README) | 2 |
| Búsqueda normal que lo encontró | 0 (ya se ve en los topics, el nombre o la descripción) |

Reglas, en este orden:

1. **Mínimo de 2 puntos** por categoría: basta un topic fuerte o una frase fuerte, pero un topic débil solo necesita el apoyo del nombre, la descripción u otro topic relacionado.
2. **El texto del autor manda.** Una categoría específica respaldada por un solo topic se descarta cuando otra tiene apoyo en el nombre o la descripción y es igual de fuerte o más. Una mención de paso no anula un topic fuerte, y dos topics de la misma categoría son más que una etiqueta suelta.
2b. **Seguridad de IA combinada con otras áreas.** La IA se combina con pentesting, red team o blue team, así que "Seguridad de IA" se mantiene junto a una categoría más fuerte cuando el repo tiene al menos un topic fuerte de IA **y** menciona IA en el nombre o la descripción (`aiMentions`: AI, LLM, agentic, MCP, Claude, IA, 人工智能…, como palabras completas). La mención solo confirma el topic: no suma puntos, no basta para entrar en la categoría y no respalda a "Cybersecurity". "jailbreak" es un topic débil y no activa esta regla.
3. **Frases compuestas.** Una frase contenida en otra más larga de otra categoría pertenece a la larga, salvo que sea su última palabra: "penetration testing agents" es seguridad de IA; "agentic pentesting" es pentesting y seguridad de IA.
4. **Descripciones defensivas** (`defensiveFraming`): si la descripción combina una señal defensiva (reglas de detección, honeypot, señuelo, engaño, "defend against") con un atacante como objetivo (agentes, atacantes, hackers, escáneres…), las categorías ofensivas (pentesting, red team, hacking ético, bug bounty) necesitan apoyo en el nombre: ni sus frases en la descripción ni sus topics bastan. Un verbo "detect" suelto no cuenta, porque las herramientas ofensivas también detectan cosas.
5. **Orden por fuerza de la evidencia.** "Cybersecurity" es la categoría genérica y va al final. Cuando hay una categoría específica, necesita evidencia propia. Los topics y frases de otras categorías solo la usan para rescatar un repo de seguridad que no encaja en ninguna específica.
6. **Fuera de tema, solo con evidencia.** Un repo sin categoría se descarta cuando tiene una descripción legible que no aporta apoyo. Sin descripción, o con una en un alfabeto que no podemos leer, se mantiene en la categoría genérica si tiene alguna señal de seguridad.

Una frase que termina en `*` coincide con cualquier palabra que empiece igual, para idiomas con sufijos (`saldır*`). Las palabras que significan a la vez *security* y *safety* (seguridad, segurança, Sicherheit, güvenlik, безопасность, 安全) no son señales; sus compuestos sin ambigüedad (ciberseguridad, 网络安全…) sí.

**Búsquedas de confianza (README).** Su pista suma 2 puntos solo si el nombre, la descripción o los topics muestran algún tema de seguridad. Las categorías de confianza salen de `config/queries.json`, no de los resultados de la sincronización, así que una búsqueda fallida no retira ni reclasifica repos guardados. Un repo que ya estaba guardado (aunque otra búsqueda lo vuelva a devolver) hereda esa pista solo para una categoría de confianza sin ninguna evidencia visible y con apoyo de seguridad visible; los repos nuevos no heredan nada.

Las reglas se aplican también a los repos guardados de sincronizaciones anteriores.

### Calidad (`config/blocklist.json`)

Se descartan forks, archivados, deshabilitados, repos sin descripción ni topics, propietarios o repos bloqueados y patrones típicos de spam (generadores de robux, cheats, *stealers*, cracks…). Para ocultar un repo malicioso, agrega `"owner/repo"` a `repos` o el usuario a `owners`.

### Filtros de riesgo

**Costo de la regla R9 en cada sincronización:** consulta solo las cuentas de los grupos que comparten un sitio (con caché permanente, máximo `MAX_NETWORK_LOOKUPS`, 60 por defecto) y lee hasta `MAX_README_FETCHES` README (30 por defecto) desde `raw.githubusercontent.com`, que no cuentan como consultas a la API. La homepage llega gratis en los resultados de búsqueda.

El pipeline aplica estas reglas **antes de escribir** `repos.json`, `recent.json` y `popular.json`, a los repos nuevos y a los ya guardados, en cada sincronización. Un repo oculto no aparece en ninguna pestaña, en el buscador, en las categorías ni en su ficha directa. Los códigos son neutros: dicen qué regla coincidió, no afirman que un repo sea malicioso.

| Código | Efecto | Regla |
|---|---|---|
| `R1-estrellas-sin-forks` | Oculto | 100 estrellas o más y 0 forks |
| `R2-marca-no-oficial` | Oculto | Se presenta como un producto conocido (antivirus, VPN, gestor de contraseñas, software comercial, Ghidra, Splunk…) y la cuenta no es la oficial (`config/brands.json`). Las herramientas que solo se integran con una marca, como `bitwarden-backup`, siguen visibles |
| `R3-trucos-videojuegos` | Oculto | Trucos para videojuegos |
| `R4-cracks-activadores` | Oculto | Cracks, keygens y activadores |
| `R5-jailbreak-ia` | Oculto | Jailbreaks de modelos de IA (nombre, descripción y topics) |
| `R6-herramienta-ofensiva-lista` | Oculto | Stealers, RAT, ransomware y similares listos para usar |
| `R7-kit-phishing` | Oculto | Kits y plantillas de phishing |
| `R8-repositorio-no-disponible` | Retirado | Repo guardado que GitHub confirma que ya no existe (404, 410, 451 o 403 "access blocked"), o cuya dirección ahora corresponde a **otro** repositorio (ID distinto). Si el ID coincide pero cambió el nombre o el dueño, se actualizan nombre, dueño y URL y se vuelven a aplicar las reglas. Un error temporal o un límite de la API **no** lo retira |
| `R9-red-coordinada` | Oculto | Grupo de **3 o más repos de cuentas distintas creadas con menos de 60 minutos de diferencia** que envían al **mismo sitio externo** (homepage o enlace del README). No cuentan los sitios compartidos por muchos proyectos legítimos (GitHub, GitLab, npm, PyPI, Docker Hub, tiendas de extensiones, redes sociales, insignias, DOI, etc.; lista en `src/lib/network.ts`). El sitio compartido por sí solo no oculta nada. La homepage y el ID del dueño se guardan solo en la caché privada `.cache/signals.json`, nunca en los JSON publicados. Cada red detectada se recuerda en `.cache/networks.json` (sitio, cuentas y rango de creación): en las siguientes sincronizaciones se ocultan los repos que envían a ese sitio y son de esas cuentas o de otra creada en el mismo margen, aunque la búsqueda devuelva menos de 3. Si la caché se pierde, la regla funciona igual que sin memoria |
| `R10-datos-personales-filtrados` | Oculto | Repos que venden o dan acceso a datos personales filtrados de terceros (por ejemplo 社工库 o 泄露数据 junto a una API o un servicio de consulta). No oculta herramientas para revisar tus propias filtraciones, borrar tus datos, detectar secretos expuestos o investigar brechas |
| `R11-plantilla-descarga` | Oculto | El nombre o la descripción contienen juntas "free download", "full version" y "offline installer" **y** la homepage o el README envían a descargar desde un sitio fuera de GitHub. Las frases solas no ocultan nada (un proyecto propio que publica en GitHub Releases sigue visible). El README solo se lee cuando se cumplen las frases y la homepage no basta (máximo `MAX_TEMPLATE_READMES`, 20) |
| `R12-copia-instalador-propio` | Oculto | Copias con instalador propio, por dos vías. **Vía 2** (sin topics): cuenta creada como máximo 24 horas antes que el repo **y** descripción que empieza con "Install" o "Download" **y** casi igual a la de un repo más antiguo o con más estrellas que esté en nuestros datos (si el original no está, esta vía no oculta nada). **Vía 1** exige **a la vez**: (1) al menos dos topics de descarga o instalación hechos con el nombre del propio repo (`download-X`, `install-X`, `X-downloader`, `X-installer`); (2) una cuenta creada como máximo 24 horas antes que el repo; y (3) al menos una señal más: la descripción empieza con "Install" o "Download", es casi igual a la de un repo más antiguo o con más estrellas, o el README dirige a un instalador o archivo comprimido en sus propios releases. Ninguna señal basta sola. Si la fecha de la cuenta no se puede comprobar, no oculta nada. No oculta forks ni versiones de la comunidad que se presentan como tales. La cuenta solo se consulta (con caché) para repos que ya tienen los topics (máximo `MAX_COPY_LOOKUPS`, 20), y el README solo se lee si faltan las otras señales (máximo `MAX_COPY_READMES`, 10) |
| `R13-descarga-pagina-codigo-oculto` | Oculto | Descarga a través de una página con código oculto. Exige **a la vez**: (1) un botón o enlace de descarga del README que lleva a una página github.io del mismo autor; (2) que esa página sea casi entera código codificado (≥ 50 KB, ≥ 80 % codificado y ≤ 2000 caracteres legibles); y (3) que el repo no tenga código de la herramienta (lenguaje vacío, HTML o CSS, confirmado con la lista de archivos). Una página github.io normal no oculta nada, y lo que no se pueda leer tampoco. Solo se leen repos sin lenguaje de código; los README y las páginas se leen como texto desde `raw.githubusercontent.com` y se cachean por repo y `pushedAt` (se revisan otra vez a los 7 días, o a las 24 horas si algo no se pudo leer). Primero se revisan los repos nuevos, con un máximo de `MAX_PAGE_CHECKS` (80) por ejecución; la lista de archivos es 1 consulta a la API, solo cuando la página ya coincide |
| `M1-bloqueo-manual` | Oculto | Repos u owners de `config/blocklist.json`. El motivo se anota en `reasons` y solo va al registro privado |
| `P1-estrellas-sin-forks-50-99` | Visible, fuera de Populares | Entre 50 y 99 estrellas y 0 forks |
| `P2-cuenta-menor-90-dias` | Visible, fuera de Populares | La cuenta del propietario tiene menos de 90 días |
| `P3-cuenta-no-verificada` | Visible, fuera de Populares | No se pudo verificar la antigüedad de la cuenta (error de la API o límite por ejecución) |

Las reglas R3–R7 combinan términos con contexto y tienen excepciones para el trabajo defensivo (análisis de malware, detección, YARA, pentesting y red team), así que no ocultan nada solo por una palabra suelta.

- **Excepciones:** agrega `owner/repo` a `config/allowlist.json` para recuperar un falso positivo de R1–R7 o P1. La antigüedad de cuenta sigue aplicándose.
- **Cachés:** la antigüedad de cada cuenta (`.cache/accounts.json`) y la fecha de la última verificación de cada repo guardado (`.cache/existence.json`) se conservan entre ejecuciones con `actions/cache`. La verificación rota: primero los repos nunca verificados y luego los verificados hace más tiempo, así que todos, incluidos los de 0 estrellas, van teniendo su turno. Como máximo se verifican `MAX_EXISTENCE_CHECKS` repos (300 por defecto) y se consultan `MAX_ACCOUNT_LOOKUPS` cuentas (400 por defecto) por ejecución: 700 consultas, por debajo del límite de 1000 por hora de `GITHUB_TOKEN`.
- **Lista de bloqueo manual:** `config/blocklist.json` → `repos` oculta repos concretos sin regla automática.
- **Registro de ocultos:** cada ejecución sube `hidden-log.json` y `hidden-log.csv` como *artifact* de GitHub Actions (30 días de retención), con el código y el motivo de cada repo. No se publica en la web ni se guarda en el repositorio. Como el repositorio es público, cualquier usuario con sesión en GitHub puede descargarlo desde *Actions*.


## Radar animado (portada y páginas de categoría)

Desde 1280 px, un radar en SVG y CSS asoma detrás de los recuadros Nuevos 24h, Repos y Lenguajes (`src/components/RadarSweep.tsx`). No cambia la disposición: está posicionado de forma absoluta y se achica en las páginas de categoría, donde el encabezado es más bajo.

- **Puntos:** hasta 10 repos creados en las últimas 24 horas, tomados de `recent.json` o `repos.json`, que la web ya carga. Tienen prioridad los de más estrellas, con variedad de grupos. En las páginas de categoría solo entran repos de esa categoría.
- **Grupos:** cinco, cada uno con su color **y su forma**: Ofensiva, Defensa y análisis, OSINT, IA y nube, y Seguridad general.
- **Posición:** es estable y sale del ID del repo (`src/lib/radar.ts`).
- **Interacción:** cada punto es un enlace a la ficha interna, con un área de 24 px.
- **Animación:** solo usa `transform` y `opacity`. Se detiene con la pestaña oculta, fuera de pantalla o con el botón de pausa. Con `prefers-reduced-motion` el radar queda quieto. Por debajo de 1280 px no se muestra ni se anima.

## Íconos

`public/` contiene el logo en cuatro formatos, con URL estables en la raíz: `favicon.svg` (original), `favicon-96x96.png` (el formato que Google indica para los resultados de búsqueda), `favicon.ico` (16, 32 y 48 px, para otros servicios) y `apple-touch-icon.png` (180 px, fondo oscuro hasta los bordes). Se generaron a partir de `favicon.svg`, renderizado directamente en cada tamaño, y se guardan ya listos en el repositorio. Las 6 páginas los declaran en el `<head>`, y el build falla si falta alguno.

## Verificación en buscadores e IndexNow

- `public/BingSiteAuth.xml` (Bing Webmaster Tools) y `public/yandex_1d00944996310cd7.html` (Yandex Webmaster) se publican en la raíz en cada despliegue, también en los automáticos. No van en el sitemap.
- `public/<clave>.txt` es la clave de IndexNow. Es pública por diseño.
- Después de un despliegue que viene de un **push a `main`**, el job `indexnow` toma las URL de páginas del sitemap publicado (sin `#`, fichas ni JSON), comprueba que el archivo de la clave responda 200 y las envía en una sola petición a `https://api.indexnow.org/indexnow`. Las sincronizaciones cada 3 horas y las ejecuciones manuales no envían nada. Si IndexNow falla, queda un aviso en el log y el despliegue no se marca como fallido (`scripts/indexnow.ts`).

## Despliegue en GitHub Pages con `radar.esgeeks.com`

> Nada de esto se hace automáticamente desde este repositorio. Son pasos que haces tú en GitHub y en cPanel.

1. **Pages**: *Settings → Pages → Build and deployment → Source: GitHub Actions* (ya lo activaste).
2. **Fusionar a `main`**: el workflow de despliegue se ejecuta con cada push a `main`, cada 3 horas (`cron`) y manualmente desde *Actions → Update data & deploy → Run workflow*. Los `cron` de GitHub solo corren en la rama por defecto.
3. **DNS en cPanel (BanaHosting)**: tus nameservers apuntan a BanaHosting, así que el DNS se edita en **cPanel → Zone Editor** (no en Namecheap). Agrega un registro:

   | Tipo | Nombre | Destino |
   |---|---|---|
   | `CNAME` | `radar` | `esgeeks.github.io` |

   No afecta a `esgeeks.com`, al correo ni a WordPress: solo crea el subdominio `radar`. Si ya existe un subdominio `radar` creado en cPanel, elimínalo antes para evitar conflictos.
4. **Dominio personalizado**: *Settings → Pages → Custom domain* → `radar.esgeeks.com` → *Save*. Cuando el DNS propague (de minutos a unas horas), activa **Enforce HTTPS**. GitHub emite el certificado automáticamente.
5. **Recomendado, contra el secuestro de subdominios**: verifica el dominio en *GitHub → Settings (de tu cuenta u organización) → Pages → Add a domain*. GitHub te dará un registro `TXT` para agregar en el Zone Editor.
6. **Variable `SITE_URL`**: *Settings → Secrets and variables → Actions → Variables → New variable* → `SITE_URL` = `https://radar.esgeeks.com`. Se usa para la URL canónica, Open Graph, el sitemap y para leer el dataset anterior (historial `firstSeen`).

Con el dominio personalizado activo, `esgeeks.github.io/cyber-repo-radar/` redirige automáticamente a `radar.esgeeks.com`, así que no hay contenido duplicado.

El build usa rutas relativas (`base: './'`) y enrutado por hash, así que el mismo build funciona en la raíz de un dominio, en un subdominio o en una subcarpeta.

## Despliegue alternativo por FTP (opcional)

Si algún día prefieres servirlo desde tu hosting compartido (por ejemplo `esgeeks.com/radar/`), el workflow ya incluye un paso opcional por **FTPS** que solo se activa si existe el secreto `FTP_HOST`:

1. En cPanel, crea una **cuenta FTP limitada** a la carpeta del radar (por ejemplo `public_html/radar`). Así, aunque se filtrara la clave, nadie podría tocar tu WordPress.
2. En *Settings → Secrets and variables → Actions → Secrets*, crea `FTP_HOST`, `FTP_USER` y `FTP_PASSWORD`. Opcionalmente crea la variable `FTP_REMOTE_DIR`, que por defecto es `/`, la raíz de esa cuenta.
3. Ajusta la variable `SITE_URL` a la nueva URL.

El paso usa `mirror --delete`: **borra en el destino lo que no esté en el build**. Por eso es imprescindible que la cuenta FTP esté limitada a su carpeta.

## Publicidad (AdSense)

Los espacios publicitarios están preparados pero **apagados**: no se muestra nada mientras no configures tu ID.

1. Variables de Actions: `ADSENSE_CLIENT` (`ca-pub-…`), `ADSENSE_SLOT_TOP` y `ADSENSE_SLOT_FEED` (IDs de bloque).
2. Con AdSense activo, el build **no** incluye la Content-Security-Policy estricta, porque AdSense carga código de muchos dominios de Google.
3. `ads.txt`: en un subdominio, AdSense lo busca en el dominio raíz (`esgeeks.com/ads.txt`), que ya tienes.
4. Para visitantes del EEE y Reino Unido, Google exige un CMP certificado; actívalo desde AdSense (*Privacidad y mensajes*).
5. Actualiza la política de privacidad (`src/i18n/*.ts → privacy`).

## Analítica de visitas

El sitio trae soporte para **Cloudflare Web Analytics**, que es gratis y **no usa cookies**, así que no necesita banner de consentimiento. Está apagado hasta que pongas tu token.

1. Crea una cuenta gratis en Cloudflare. No hace falta mover el DNS a Cloudflare.
2. Ve a *Analytics & Logs → Web Analytics → Add a site*, escribe `radar.esgeeks.com` y elige la opción **manual (JS snippet)**.
3. Del código que te muestra, copia solo el valor de `"token"`: 32 caracteres hexadecimales.
4. En GitHub: *Settings → Secrets and variables → Actions → Variables → New repository variable* → `CF_ANALYTICS_TOKEN` = ese token.
5. Ejecuta *Actions → Update data & deploy → Run workflow*, o espera la siguiente ejecución.

Al activarlo, el build agrega el script en `/` y `/es/`, ajusta la Content-Security-Policy y suma un párrafo a la política de privacidad.

Complementos recomendados: **Google Search Console** (verifica `radar.esgeeks.com` con un registro `TXT` en el Zone Editor y envía `sitemap.xml`) para ver búsquedas, clics e indexación.

Si prefieres **Google Analytics 4**, ten en cuenta que usa cookies: para visitantes de Europa y Reino Unido necesitas el banner de consentimiento, igual que con AdSense.

## Reseñas de EsGeeks

Cuando publiques una reseña en tu blog, agrégala en `config/reviews.json`:

```json
"reviews": {
  "owner/repo": { "url": "https://esgeeks.com/tu-articulo/", "title": "Título del artículo" }
}
```

En la siguiente sincronización, el repo mostrará la insignia **"Reviewed on EsGeeks"** y un botón a tu artículo. Solo se aceptan URLs `https` en los hosts de `allowedHosts`.

## Límites de la API y manejo de errores

| Situación | Comportamiento |
|---|---|
| Ritmo | Una petición cada 2,2 s con token (límite de 30 por minuto) y cada 6,5 s sin token |
| `403` / `429` | Respeta `Retry-After` y `X-RateLimit-Reset`; si no hay cabeceras, backoff de 15 s, 30 s, 60 s… (máx. 4 reintentos, espera máx. 90 s) |
| `5xx` y errores de red | Backoff exponencial, con un máximo de 4 reintentos |
| `422` (consulta inválida) | Se registra y se omite esa búsqueda |
| Más del 50 % de búsquedas fallidas | El job falla **sin publicar**: sigue en línea la última versión buena |
| Algunas búsquedas fallidas | Se publica con `partial: true` y la interfaz muestra un aviso |
| Repos que no aparecen en una ejecución | Se conservan hasta 24 h con sus métricas a fecha de `lastSeen` |
| Datos viejos (fallo del cron) | Aviso amarillo después de 6 h y rojo después de 24 h |
| Tamaño | Máximo 3500 repos, con lugares reservados por pestaña: 700 para Populares (los más estrellados de 90 días), 600 para Actualizados recientemente (los más estrellados con push en 7 días) y el resto para los más nuevos (30 días). Los lugares que un cupo no usa pasan al siguiente (`src/lib/capacity.ts`) |

## Mantenimiento

- **Cron inactivo**: GitHub desactiva los workflows programados de repos públicos tras **60 días sin commits**. El job `keepalive` del workflow lo evita: en cada ejecución programada vuelve a habilitar el workflow por la API, sin crear commits. Si aun así se desactiva, reactívalo en *Actions → Update data & deploy → Enable workflow*.
- **Dependabot** propone actualizaciones semanales de npm y de las acciones.
- **Ajustar el radar**: edita los archivos de `config/`. Las pruebas validan las consultas en CI.
- **Licencia**: todos los derechos reservados (ver `LICENSE`). El código es visible por transparencia.
