# 智能体沙箱镜像：每次运行起一个容器当隔离边界，run 结束即销毁。
# 构建（pi-runtime-sandbox，由 docker/scripts/start.sh 自动执行）：
#   docker build -f pi-runtime/sandbox.Dockerfile -t pi-runtime-sandbox:latest pi-runtime
# 源可覆盖（默认国内镜像，服务器外网受限环境直接可用）：
#   --build-arg ALPINE_MIRROR=https://mirrors.aliyun.com
#   --build-arg PIP_INDEX_URL=https://mirrors.aliyun.com/pypi/simple
#
# 依赖取并集：药品 OCR（first-time-drug-information-extraction）与教育素材（edu-eval-material-gen）
# 共用同一 tag，任一方单独重建都会覆盖对方的依赖，因此这里统一预装两边所需包。
# 药品 OCR 的 check_env.py 硬要求 Python 3.12 + pypdfium2/PIL/cv2/numpy/requests：
#   - numpy/pillow/requests/opencv 走 apk（musl 原生）；
#   - PDF 渲染/文字层用 pypdfium2（发 musllinux wheel，可直接 pip 装）；
#     PyMuPDF 只发 glibc wheel 且 Alpine 系统 mupdf 缺 C++ wrap 头，musl 下无法安装/编译，故弃用。
# 教育素材脚本按需 import python-docx/openpyxl/python-pptx/pdfplumber/pypdf。
# 沙箱运行期无外网，所有依赖必须在构建期装好。
ARG ALPINE_MIRROR=https://mirrors.aliyun.com
ARG PIP_INDEX_URL=https://mirrors.aliyun.com/pypi/simple
ARG OXR_BASE_URL=

FROM alpine:3.20
# ARG 在 FROM 前声明仅供 FROM 行使用，阶段内需重新声明才能带入默认值
ARG ALPINE_MIRROR
ARG PIP_INDEX_URL
ARG OXR_BASE_URL
# node/npm 提供 npx，用于运行 JS 系 MCP server；python3/py3-pip 保留给
# 用户上传的课程或其他 skill 运行时使用。
# 模板与文档处理已由 Node MCP 完成，不再预装 python-docx / openpyxl /
# python-pptx / pdfplumber / pypdf 等模板解析包。
# py3-opencv 提供 cv2、py3-numpy/py3-pillow/py3-requests 提供 OCR 脚本依赖
RUN sed -i "s#https://dl-cdn.alpinelinux.org#${ALPINE_MIRROR}#g" /etc/apk/repositories \
  && apk add --no-cache bash coreutils findutils git ripgrep python3 py3-pip nodejs npm \
     py3-numpy py3-pillow py3-requests py3-opencv
# 注意：alpine 3.20(Python 3.12) 启用 PEP 668，系统级 python 需
# --break-system-packages 才允许 pip 装包（技能脚本用系统 python3 直跑，
# 不能走 venv，否则 Agent 调 python3 时 import 不到）。
RUN pip install --no-cache-dir --break-system-packages --index-url "${PIP_INDEX_URL}" \
       pypdfium2 \
       python-docx openpyxl python-pptx pdfplumber pypdf
# 注入 OXR/SoMark 服务地址：技能脚本默认读 SOMARK_BASE_URL / OXR_BASE_URL，
# 否则 somark 默认 127.0.0.1:8000 会让 agent 运行时摸索地址、首跑失败。
# 部署到不同服务用 --build-arg OXR_BASE_URL=... 覆盖。
ENV SOMARK_BASE_URL=${OXR_BASE_URL} OXR_BASE_URL=${OXR_BASE_URL}
WORKDIR /workspace
