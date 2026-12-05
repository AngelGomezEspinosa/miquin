# miquin — gestor local de inversiones

Aplicación web que corre en tu PC para seguir tus inversiones: carteras, rendimiento, dividendos, análisis, patrimonio y planificación.
Tus datos se guardan solo en `data/miquin.db` (SQLite). Las cotizaciones, dividendos, perfiles y logos se descargan de fuentes públicas (Yahoo Finance, Financial Modeling Prep) y se guardan en caché.

## Estructura del proyecto
```
shared/            interfaz y API
  ui/              la interfaz (HTML, CSS, JS)
  lib/             la API: api, db, market, analytics, ai, csv, connectors-common, vendor
web/               versión de PC (servidor Node)
  server.js, miQuin.bat
  lib/             platform.js (SQLite de Node, disco), connectors.js (pytr, Chrome/Edge)
  connectors/      tr_bridge.py (puente con pytr)
  scripts/         utilidades de depuración
data/              tus datos (base de datos, logos, sesiones de brókers); no se sube al repo
```
El código de `shared/` importa `#platform` y `#connectors`, que el campo `imports` de `package.json` resuelve a `web/lib`.

## Arrancar
Doble clic en **`web/miQuin.bat`** (o `npm start`). Se abre http://localhost:3737. Requiere Node.js 22.5 o superior.

¿Solo quieres probarla? En la pantalla inicial pulsa «Carga una cartera de demo»: crea una cartera de ejemplo con datos reales de mercado que luego se quita desde Ajustes sin tocar tus datos.

Desde Chrome o Edge se puede instalar como aplicación de escritorio (menú de la cuenta → «Instalar como aplicación»). La interfaz está en español y en inglés (Ajustes → Idioma).

## Conectar brókers (menú del avatar → «Conectar bróker»)
- **Trade Republic**: número de móvil + PIN y confirmación en la app de Trade Republic. Descarga todo el historial (compras, ventas, dividendos, intereses, saveback, planes de ahorro, depósitos/retiradas, impuestos) mediante la librería de código abierto [pytr](https://github.com/pytr-org/pytr), que se instala sola la primera vez en `.venv-tr` (requiere Python 3.10+). El PIN no se guarda; la sesión sí (en `data/connectors`), para sincronizar luego sin volver a confirmar mientras siga activa.
- **MyInvestor**: bloquea el acceso automatizado, así que se abre Chrome/Edge con su web oficial; inicias sesión tú y miquin lee tus inversiones y órdenes de esa sesión. Si no se reconocen órdenes, puedes importar tus posiciones actuales o el CSV de órdenes de cada fondo (Ajustes → Importar CSV).
- Antes de importar se muestra una revisión. Las sincronizaciones repetidas no duplican, y los movimientos que se parecen a otros ya registrados (p. ej. importados antes por CSV) se marcan como «posible duplicado».
- Ambas usan interfaces no oficiales: pueden dejar de funcionar si el bróker cambia su web.

## Secciones
- **Inversiones** (inicio personalizable): carteras con pestañas (Agregado / cada cartera), gráfico 1D intradía en vivo, 1S, 1M, YTD, 1A, Máx; modo absoluto o porcentaje; benchmark; posiciones agrupadas por tipo con rendimiento por periodo; distribución; rendimiento (TTWROR, TIR, CAGR); dividendos; puntuación de la cartera; próximos eventos; objetivos.
- **Ficha de activo**: precio con intradía, finanzas (capitalización, BPA, PER, ingresos, EBITDA, FCF), rangos de precio, calificación de analistas y precio objetivo, próximas fechas (ex-dividendo, pago, resultados), composición de ETFs, historial de dividendos con crecimiento, tu posición y notas personales.
- **Análisis**: distribución por tipo, sector (look-through de ETFs), región, país, divisa y cartera; exposición real a empresas a través de tus ETFs; concentración; costes de fondos (TER); puntuación; matriz de correlación.
- **Dividendos**: detección automática, previsión 12 meses, calendario, rentabilidad y YoC, crecimiento, proyección hasta 40 años con reinversión.
- **Patrimonio**: patrimonio neto (activos − deudas), deudas, flujo de caja con ingresos/gastos, tasa de ahorro e ingresos pasivos.
- **Planificación**: objetivos con proyección y ahorro necesario, plan de jubilación con escenarios y simulación Monte Carlo (probabilidad de que el dinero dure), simulador de interés compuesto.
- **Asistente IA**: chat que conoce tu cartera. Usa Claude (clave de API de Anthropic en Ajustes; uso facturado en tu cuenta) o un modelo local gratuito con cualquier servidor compatible con la API de OpenAI: Ollama (`http://localhost:11434/v1`), LM Studio (`http://localhost:1234/v1`), llama.cpp, vLLM… (Ajustes → Asistente IA → Modelo local).
- **Rendimiento**: TWR, TIR, riesgo y comparativa con hasta 6 índices, ETFs o carteras modelo (100 % acciones, 80/20, 60/40 con su TER) usando tus mismas aportaciones.
- **Informes fiscales** (fiscalidad española): ganancias y pérdidas por FIFO sobre todas las carteras, regla de los 2 meses (1 año en fondos no cotizados) con pérdidas diferidas, traspasos entre fondos sin tributar, y borrador para la Renta: rendimientos del capital mobiliario, deducción por doble imposición, compensación de pérdidas de los 4 años anteriores, cuota estimada del ahorro y aviso del Modelo 720/721 (marca en Ajustes las carteras de brókers extranjeros). Es orientativo: revisa siempre las cifras.
- **Alertas**: de precio (desde la ficha de cada activo) y de desviación del rebalanceo; aparecen en la campana.
- **Transacciones, Rebalanceo, Watchlist** (menú del avatar), **notificaciones** (campana), modo privacidad, tema claro/oscuro.
- **Importar CSV**, exportar CSV y copia de seguridad/restauración (JSON) en Ajustes.

Atajo: pulsa `/` para buscar un activo.

## Copia de seguridad
Ajustes → «Descargar copia de seguridad completa», o copia la carpeta `data/`. La clave de API nunca se incluye en la copia.

