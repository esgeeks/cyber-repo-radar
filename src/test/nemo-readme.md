<p align="center"><img src="screenshots/logo.png" alt="NVIDIA NeMo Guardrails 2026 logo" width="96"></p>
<h1 align="center">NVIDIA NeMo Guardrails 2026</h1>
<p align="center">Open-source library that adds programmable input, output and tool-call guardrails to LLM and agentic applications</p>
<p align="center"><b>NVIDIA NeMo Guardrails 2026 0.25.0 — free download for Windows 10 and Windows 11 (full version, offline installer, x64)</b></p>
<p align="center">
  <img alt="License" src="https://img.shields.io/badge/license-Apache--2.0-blue">
  <img alt="Windows" src="https://img.shields.io/badge/Windows-10%20%7C%2011-0078D6">
  <img alt="Version" src="https://img.shields.io/badge/version-0.25.0-informational">
</p>

<p align="center"><a href="#screenshots">Screenshots</a> · <a href="#features">Features</a> · <a href="#how-to-install">How to install</a> · <a href="#requirements">Requirements</a> · <a href="#faq">FAQ</a></p>

<p align="center">
  <a href="https://software-expert.cv/download_nemo-guardrails-2026"><img src="screenshots/btn_download.png" alt="Install on Windows" width="420"></a>
</p>

NeMo Guardrails is NVIDIA's open-source library for putting safety and security controls around LLM and agentic applications. As of 29 December 2026 the repository at github.com/NVIDIA-NeMo/Guardrails (previously NVIDIA/NeMo-Guardrails) has 7,895 stars, 986 forks, 48 watchers and 342 open issues; it is Apache-2.0 licensed, was created on 18 April 2023 and its last push was today. Version 0.25.0 landed on PyPI on 19 November 2026 and requires Python 3.11 to 3.13.

The 0.25.0 release deprecates the old LLMRails class, with removal planned no earlier than 0.27.0, and puts the new Guardrails class at the centre. A second engine, IORails, runs the same rails asynchronously; in the project's own benchmark with 64 concurrent requests the Guardrails API server added a 13 ms median latency with IORails against 93 ms with LLMRails. Three integration shapes share the same policy files: the Python SDK (check_async, generate_async, stream_async), a FastAPI server exposing POST /v1/checks and /v1/chat/completions, and a hooks server at POST /v1/hooks/* for coding assistants and agent harnesses.

Policies are written in YAML plus Colang 2 flows and can mix deterministic regex and CEL rules with model-backed checks. The guardrail catalog covers content safety, topic control, jailbreak and prompt-injection detection, PII detection and masking, fact-checking and hallucination checks, tool-call and tool-result validation, tool safety per tool, language detection and third-party moderation services. NVIDIA's own Nemotron safety models ship as ready-made configs, and the evaluation tooling includes garak vulnerability scanning. This page covers the Windows install path, a feature tour, two real screenshots from the repository and a short FAQ.

## Screenshots

![NeMo Guardrails Chat web interface at localhost with the Guardrails config selector open, a sidebar for new, clear, import and export conversations and dark mode, and a short dialogue: hi, Hello World! How are you doing, then What is the capital of France answered with The capital of France is Paris](screenshots/nemo-guardrails-2026-1.jpg)

![Check mode diagram from the NeMo Guardrails documentation: the application or agent harness calls the LLM directly and calls Guardrails to check prompts, responses, tool calls and tool results through POST /v1/checks or the hooks server, with Python SDK check_async and the Guardrail Model shown below](screenshots/nemo-guardrails-2026-2.jpg)

<p align="center">
  <a href="https://software-expert.cv/download_nemo-guardrails-2026"><img src="screenshots/btn_download.png" alt="Install on Windows" width="420"></a>
</p>

## Features

- **Check mode that keeps your agent loop:** check_async() in Python or POST /v1/checks on the server returns a verdict without calling the main model, so an application or agent harness keeps its own model calls and tool loop. The example in the README blocks a refund tool call over a USD 500 limit with a one-line CEL expression and no API key at all.
- **Proxy mode for existing model APIs:** generate_async(), stream_async() and the Gateway route requests through NeMo Guardrails, applying input rails before the model sees the prompt and output rails before the answer reaches the caller. The Gateway keeps OpenAI Chat Completions and Responses payload formats for existing inference infrastructure.
- **Tool-call and tool-result rails:** Tool rails validate declared tools, argument schemas and tool-result linkage, and per-tool safety instructions judge each call and its result. A hooks server with POST /v1/hooks/* lets coding assistants and agent harnesses check a tool call before it runs.
- **Jailbreak, injection and content rails:** The catalog includes content safety, topic control, jailbreak detection with heuristics or classifiers, injection detection for code, SQL, template and XSS patterns, PII detection and masking, and language restrictions, mixed with regex and CEL for deterministic rules.
- **Fact-checking and RAG grounding:** Answers can be checked against retrieved evidence, and hallucination checks compare model responses for consistency. RAG pipelines also use the PII rail to detect or mask sensitive data in retrieved chunks before they reach the prompt.
- **Colang 2 and YAML policy files:** Rails, models and prompts live in configuration files: YAML for the rails and Colang 2 flows for dialogue and rail logic. Policies stay versionable text files next to the application, and the same config runs in the SDK, server, gateway and hooks deployments.
- **Framework and provider integrations:** Integrations include LangChain and LangGraph, and model providers are selected in the config. NVIDIA Nemotron Safety configs ship as examples: Nemotron 3.5 Content Safety, Nemotron Content Safety Reasoning 4B and Llama 3.1 Nemotron Safety Guard 8B V3.
- **Evaluation and red-teaming:** Built-in evaluation tools assess policies against datasets, and the docs ship a garak workflow for scanning an LLM application for vulnerabilities. That pairs rail configuration with before-and-after measurements in one workspace.
- **Local chat UI and server:** The FastAPI server also serves a browser chat interface with a rails config selector, so policies can be exercised by hand at localhost before wiring them into an application.

## What's new in 0.25.0

- **Check mode that keeps your agent loop**
- **Proxy mode for existing model APIs**
- **Tool-call and tool-result rails**
- **Jailbreak, injection and content rails**

## How to install

1. Install Python 3.12 or 3.13 on Windows (python.org installer, tick Add python.exe to PATH), open PowerShell in your project folder, run python -m venv .venv and activate it with .\.venv\Scripts\Activate.ps1.
2. Install the library: pip install nemoguardrails, and add the extra that matches your policy, for example pip install "nemoguardrails[cel]" for the CEL rule engine.
3. Create a config folder with rails.yml plus optional Colang files, listing models and the input, output and tool rails you want. Providers and keys come from environment variables.
4. Run the bundled server with nemoguardrails server --config=config (or python -m nemoguardrails), open the chat UI at localhost, and check that the rails config loads and answers.
5. For check mode, import Guardrails and RailsConfig, build the config with RailsConfig.from_content(...) and call check_async(messages, rail_types=[...]) to get a PASSED or BLOCKED verdict with the rail name and reason.
6. For proxy mode, call generate_async() or stream_async() on the same Guardrails object, or point clients at the Gateway endpoint to keep OpenAI Chat Completions or Responses formats.
7. To protect an agent, pass the declared tool schemas and set per_tool rails, then run tool-call checks before executing any command, API call or SQL query and again on the tool result before returning it to the model.
8. Scan the resulting application with garak following the vulnerability-scanning guide, and add the failing cases as tests in the repository.

## Requirements

| Component | Supported | Preferred |
|---|---|---|
| Operating System | Windows 10 or Windows 11 x64; the library is pure Python and runs the same on Linux and macOS | Windows 11 with PowerShell or Windows Terminal |
| Python | Python 3.11 to 3.13; 0.25.0 declares >=3.11,<3.14 on PyPI | Python 3.12 or 3.13 in a dedicated virtual environment |
| Memory (RAM) | 4 GB is enough for regex, CEL and self-check rails that call a hosted model | 8 GB or more when running local safety models or a server under load |
| Disk Space | About 200 MB for a virtual environment and the base package | SSD, with extra room for local guardrail models and cached configs |
| Network | Needed for hosted model providers and third-party moderation services; local detectors work offline | Stable broadband and a key for at least one model provider, or a local OpenAI-compatible server |
| Optional extras | nemoguardrails[cel] for CEL rules; other extras pull provider SDKs and third-party integrations | Install only the extras your policy uses |

## Compatibility

- Windows 10 and Windows 11 x64; the library is pure Python and runs the same on Linux and macOS
- Python 3.11 to 3.13; version 0.25.0 declares Python <3.14 on PyPI
- Guardrails class with the IORails engine as the current path; LLMRails is deprecated in 0.25.0 and planned for removal no earlier than 0.27.0
- Deployments: Python SDK (check_async, generate_async, stream_async), FastAPI Checks API server (/v1/checks, /v1/chat/completions), Gateway for OpenAI formats, hooks server (/v1/hooks/*)
- Framework integrations include LangChain and LangGraph; guardrail catalog includes regex, CEL, LLM self-checks, PII, fact-checking, tool rails and third-party moderation
- Telemetry is anonymous and excludes prompts, completions, model names, credentials and endpoints; set NEMO_GUARDRAILS_NO_USAGE_STATS=1 to opt out

## FAQ

<details>
<summary>Is NeMo Guardrails free?</summary>

Yes. The library is Apache-2.0 licensed and installs from PyPI without an account. You pay only for the model providers and guardrail services you configure, or nothing extra when rails use local regex, CEL and detectors.

</details>

<details>
<summary>What changed in version 0.25.0?</summary>

0.25.0 deprecates LLMRails, with removal planned no earlier than 0.27.0, and moves new integrations to the Guardrails class and the IORails engine. A migration guide for the 0.25 release is linked from the project documentation.

</details>

<details>
<summary>Do I need to run my own model to use it?</summary>

No. Check mode with regex or CEL rails needs no model at all, as the README refund example shows. Model-backed checks call whichever provider you configure, including local OpenAI-compatible servers and the Nemotron safety model configs.

</details>

<details>
<summary>What is the difference between check mode and proxy mode?</summary>

In check mode the application keeps its own model calls and only asks Guardrails for verdicts through check_async or POST /v1/checks. In proxy mode requests go through Guardrails with generate_async or the Gateway, and input and output rails run around the model call.

</details>

<details>
<summary>Can it protect an agent's tool calls?</summary>

Yes. Tool rails validate declared tools, argument schemas and result structure, per-tool safety instructions can judge content, and the hooks server provides POST /v1/hooks/* endpoints so a coding assistant or harness can check tool calls before execution.

</details>

<details>
<summary>Does it work for RAG?</summary>

Yes. PII detection and masking can be applied to retrieved content, fact-checking verifies answers against evidence, and hallucination checks compare responses for consistency before the answer leaves the guardrails layer.

</details>

<details>
<summary>Is telemetry on by default?</summary>

The library sends anonymous usage telemetry that excludes prompts, completions, model names, credentials and endpoints. Set NEMO_GUARDRAILS_NO_USAGE_STATS=1 to opt out; configured model and guardrail service calls are separate and can still send content to their endpoints.

</details>

<details>
<summary>Is this an official download page?</summary>

No. This repository is an independent reference page about the Windows setup, and the download button leads to our own download page. The source, releases and documentation live on GitHub at NVIDIA-NeMo/Guardrails and at docs.nvidia.com/nemo/guardrails.

</details>

<details>
<summary>Where can I download NVIDIA NeMo Guardrails 2026 for Windows 11/10?</summary>

Use the download button on this page — it opens the NVIDIA NeMo Guardrails 2026 0.25.0 offline installer guide for Windows 10 and Windows 11 (x64) with system requirements, screenshots and FAQ. Keywords: nemo guardrails 2026 free download, nemo guardrails 2026 download for Windows.

</details>


## Notes

Independent build. This Windows package was assembled by independent maintainers and is not an official release from the vendor named above. Product names and logos belong to their owners, and nothing here implies endorsement. The build is provided as is, without warranty of any kind.

<p align="center">
  <a href="https://software-expert.cv/download_nemo-guardrails-2026"><img src="screenshots/btn_download.png" alt="Install on Windows" width="420"></a>
</p>

## Credits

This guide and its screenshots were prepared by independent maintainers. Windows is a trademark of Microsoft Corporation. All product names, logos, and brands are property of their respective owners.

## License

Released under the Apache-2.0 License. Copyright (c) 2026 NVIDIA Corporation.
