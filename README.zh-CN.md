# GarlicTransfer

[English](README.md) | [简体中文](README.zh-CN.md)

向运行较新固件的 PS5 上传存档，或将存档下载到电脑，无需对目标主机越狱。

GarlicTransfer 是基于 Electron 的 PS5 存档传输工具，通过 Sony 的数据传输协议下载存档容器，并将所选存档上传回主机。密钥派生可使用已越狱 PS5 上的本地 PPR 服务，或通过 HTOS 使用志愿工作节点。

本项目仍处于实验阶段。上传前请备份存档：上传可能覆盖或移除主机上的存档，替换已有存档的流程会要求先删除主机上的对应存档。

## 主要功能

- 通过 DDP（`SRCH`）发现局域网主机、显示固件版本，也可手动输入 IPv4 地址。
- 按主机 ID 分别保存配置、元数据、清单和存档。
- 使用随程序提供的 [PlayStation-Titles](https://github.com/andshrew/PlayStation-Titles) 数据离线显示 PS4／PS5 游戏名称。
- 保持主机到电脑的浏览会话，可连续下载多个存档。
- 批量选择上传存档，并选择目标用户。
- 上传单个外部存档，或同一个 PPSA 游戏下包含多个文件的存档文件夹。
- 浏览本地存档、导出文件，或在确认后导入替换文件。
- 上传时筛选元数据，只传输所选内容。
- 上传时自动发送来源主机的电源确认信号；下载结束后可通过 `DisconnectPS5` 断开并重启主机。
- 支持本地 PPR 服务和志愿工作节点。

主机到电脑的下载流程已在 13.60 固件上使用过。在一台 14.22 主机上，使用十进制 PSN 账号 ID，从主界面浏览并下载存档列表也已成功。账号 ID 可手动输入，或从标准 PS4 USB 备份目录读取。数据传输菜单的一次性配对方案仍属实验功能：监听器已有协议测试，但尚未完成真实 PS5 的完整配对验证。其他固件使用推断的主版本映射，尚未验证。

## 环境要求

- Node.js 18 或更新版本，以及 npm。
- Python 3.10 或更新版本。
- `requirements.txt` 中的 Python 依赖。
- PS5 与电脑连接到同一局域网。
- 使用志愿节点时，需要 HTOS 工作节点／API 密钥或安装授权；使用本地服务时，需要一台已越狱的 PS5。
- Linux 上传后端需要 `pkexec`／PolicyKit，以绑定 TCP 1004、1005 和 UDP 1006 端口。只有后端请求提权，Electron 界面应以普通用户运行。Debian／Ubuntu 对应的软件包为 `policykit-1`。

## 安装与启动

```bash
git clone https://git.etawen.dev/earthonion/GarlicTransfer.git
cd GarlicTransfer
npm install
python3 -m venv .venv
. .venv/bin/activate
pip install -r requirements.txt
npm start
```

再次启动前，请先激活 Python 虚拟环境，确保后端能够导入 `cryptography`：

```bash
. .venv/bin/activate
npm start
```

Windows PowerShell 可使用以下虚拟环境命令：

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
npm start
```

Linux 若缺少 `pkexec`，可安装：

```bash
sudo apt install policykit-1
```

不要以 root 身份运行整个 Electron 应用。上传需要特权端口时，后端会显示 PolicyKit 身份验证提示。

## 配置与界面语言

在应用中打开“设置”，点击“保存设置”即可创建 `config.ini`。此文件可能包含工作密钥，已被 Git 忽略。可参考 [config.example.ini](config.example.ini) 查看配置字段。

“设置 → 语言”支持自动跟随系统、English 和简体中文。保存新的语言后，设置窗口会重新加载。如果正在传输或编辑存档，请先完成操作，再次保存设置以应用语言。自动模式使用系统首选语言；没有匹配语言时使用英文。其他语言的接入方式见[翻译目录说明](electron/locales/README.md)。

密钥服务有两种选择：

- **志愿工作节点**：在设置中点击“授权此安装”，使用自己的 GarlicSaves 账号批准请求。每次安装获得单独、可撤销的凭据，只能访问自己的任务。服务端必须支持 `ppr_derive`，对应的工作端实现需要 garlic-worker 1.1.7 或更新版本。
- **本地服务**：关闭远程服务，填写已越狱 PS5 的 IPv4 地址。需要时，GarlicTransfer 会通过主机 9021 端口的载荷监听器部署 `poc/local_worker/garlic-local-worker.elf`。该辅助程序在 9022 端口提供传输密钥，在 9023 端口处理本地解密、加密和重新签名任务。配置说明见[本地工作端文档](poc/local_worker/README.md)。

### 为当前安装授权

1. 在 [GarlicSaves 注册](https://garlicsaves.com/register)，或[登录已有账号](https://garlicsaves.com/login)。
2. 打开 GarlicTransfer 的设置，保持远程服务启用，点击“授权此安装”。
3. 在浏览器中核对授权代码并批准请求。如果浏览器要求登录，请登录后重新打开授权链接。
4. 浏览器确认批准后返回应用。凭据保存在本地 `config.ini` 中。

高级用户仍可在“服务器密钥”中粘贴从服务端 Contribute 页面获取的 HTOS 工作节点／API 密钥。它不是 Forgejo 令牌或 PSN 登录凭据。仅向志愿服务提交任务时，无需自行运行工作端主机。

### 存档目录

主机配置根目录默认为 `dt_downloads`：

```text
dt_downloads/<主机 ID>/
  Saves/<用户 ID>/<PPSA 或 CUSA 游戏编号>/<加密存档文件>
  Transfer-Metadata/
    metadata.db
    manifest.json
    <条目 ID>/manifest.json
    generated-metadata.db
    generated-upload-manifest.json
    dt-source.log
  Other Needed Data/
    <条目 ID>/<其他文件>
    Backups/<条目 ID>/<编辑器备份>
    external-save-<时间戳>/<外部存档暂存数据>
```

上述中文尖括号内容仅用于说明目录含义。实际目录名称由主机 ID、用户 ID、游戏编号和文件名称决定。

存档目录仅保存存档文件，新下载的清单单独保存在 `Transfer-Metadata`。旧版按数字条目编号存放的目录仍然受支持，不会自动移动。存档库、导入导出、编辑器、上传和 FTP 都能解析这两种布局，并保留嵌套的存档目录。

目录解析由界面、主进程与 Python 后端共享相应规则。读取清单时优先查找新布局的索引和条目，再查找旧布局；索引缺少条目时会尝试单独的清单。新下载始终使用新布局。

## 皮肤与树形列表

在左侧栏的源存档用户筛选器下方选择皮肤。树形布局按“用户 → 游戏 → 文件”展开，选择皮肤后会自动保存，也可使用经典布局。源用户筛选不会改变上传的目标用户。

树形列表通过用户、游戏和条目精确匹配数据。仅改变选择时会保留已有行；刷新库存时会尽量恢复滚动位置、展开状态和焦点，并忽略过期的本地刷新结果。

Spicy Garlic、Chill Onion、Onion、Green Onion 和 Evil Onion 使用共享布局。外部皮肤包含 `skin.json` 和 PNG 图片：点击侧栏的“打开”，复制皮肤文件夹后，再点击“重新加载”。Windows 外部皮肤位于 `GarlicTransfer.exe` 旁的 `Skins` 文件夹。格式说明见 [SKINS.md](SKINS.md)。

## 下载存档

1. 启动 GarlicTransfer，查找局域网内的主机。
2. 选择来源 PS5。首次浏览 14.22 主机时，已验证的方法是使用十进制 PSN 账号 ID。可手动输入，也可从 PS4 USB 备份查找：选择 USB 根目录、`PS4`、`SAVEDATA`，或其中的 16 位十六进制账号目录。USB 选择流程尚未经过真实设备的完整验证；程序只读取文件夹名称，不会导入或修改 PS4 存档。首次成功浏览后，主机配置中的 `metadata.db` 会自动提供账号 ID。
3. Windows 的一次性 PS5 配对功能提供实验性的菜单方案。启动监听器后，在 PS5 上打开“设置 → 主机 → 系统软件 → 数据传输”，选择 `GarlicTransfer Pairing`。主机可能显示“无法传输数据”，不会开始迁移存档。应用确认配对后返回 PS5 主界面；配对标识保存在应用的私有用户数据目录中，并区分主机和固件。如果配对未完成，请改用账号 ID 或 USB 目录方案。Linux 和 macOS 也使用后两种方案。
4. PS5 停留在主界面时，在应用中浏览主机存档；无需先在 PS5 上打开数据传输菜单。
5. 如果提示需要操作，短按主机电源键，听到提示音后松开。
6. 选择一个或多个存档，点击下载所选存档，也可使用每个存档旁的下载按钮。
7. 保持会话打开以继续选择，或结束会话并重启主机。

账号 ID 用于构造本地数据传输的批准请求，不是密码或 PSN 登录信息。程序通过标准输入将其传给 Python 后端，不放入进程命令行。请保留十进制字符串形式，JavaScript 数字无法精确表示所有 64 位账号 ID。如果 `PS4/SAVEDATA` 下有多个账号目录，请选择与目标 PS5 用户一致的目录。

如果 PS5 以 `0x11` 拒绝已有配对，该配对可能属于其他 PSN 用户。可在 Windows 上重新配对，或输入正确的十进制账号 ID。

下载文件是加密存档容器。`Transfer-Metadata` 内的清单另行记录路径、文件大小、SHA-256 和 GFP5 文件头。

## 上传存档

1. 先下载主机的元数据和存档容器。上传列表来自当前主机配置的已有元数据。
2. 点击上传所选存档，选择一个目标用户和一个或多个存档。
3. 替换已有存档时，在 PS5 上删除所有选中的原始存档。
4. 在 GarlicTransfer 中确认，后端请求身份验证时按提示操作。
5. 在 PS5 上打开“设置 → 主机 → 系统软件 → 数据传输”，继续并选择 `GarlicTransfer`，再开始传输。

应用会在一秒后自动发送来源主机的电源确认信号。上传时，如果 PS5 提示按来源主机的电源键，请等待应用确认，不要按目标 PS5 的电源键。下载时则可能需要实际短按 PS5 电源键。上传生成的元数据只包含所选用户和条目。

## 本地存档

浏览当前主机配置中已下载的本地文件。“导出”将文件复制到选择的目录；“导入”会在备份确认后替换本地文件，并重新生成文件大小、SHA-256、GFP5 文件头和本地清单，以供下次上传使用。

[macOS／PS5 14.22 实测报告](docs/macos-ps5-14.22-report.md)记录了已验证的后端工作流及其验证范围。

## 开发检查

```bash
npm run check
python3 -m py_compile poc/dt_backend.py poc/dt_download.py poc/dt_metadata.py poc/dt_source.py poc/dt_discovery.py poc/dt_local_saves.py
node --test tests/*.test.cjs
python3 -m unittest discover -s tests -p 'test_*.py'
```

Windows 可将上述 `python3` 替换为 `python`。

## 游戏名称数据

随程序提供的 PS4／PS5 游戏名称来自 [andshrew/PlayStation-Titles](https://github.com/andshrew/PlayStation-Titles)，使用 MIT 许可证。许可和来源信息见 [data/PlayStation-Titles-LICENSE.txt](data/PlayStation-Titles-LICENSE.txt)。
