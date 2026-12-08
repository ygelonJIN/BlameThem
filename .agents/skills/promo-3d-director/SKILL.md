---
name: promo-3d-director
description: Direct and render cinema-grade 9:16 vertical 3D promotional shorts for BlameThem.shop using headless Blender 5.3 Python (bpy) + FFmpeg/Remotion audio & typography compositing. Synthesizes Blender 5.3 modeling/PBR/lighting/animation/Cycles/EEVEE, 9:16 shot-recipe camera grammar, commercial motion rules, and automated QA. Use whenever planning, building, or rendering 3D promo videos.
---

# Promo 3D Director — Blender 5.3 电影级 9:16 宣发导演技能

融合自 `EL4CTEO/blender-skills`（Blender 5.3）、`arjun988/blender-skills`（导演/摄影机/粗野工业风/合成）、`video-shotcraft`、`motion-video-kit`、`lemo-opuscar`，专为 `BlameThem.shop` 打造：**Blender 5.3 无头拍电影级 3D 画面 + `mimo-v2.5-tts` 配音与空间音效 + FFmpeg/Remotion 后期收口**。

---

## 一、BlameThem.shop 业务与合规红线

1. **单条打样制**：任何新 3D 题材先做 **1 条** 打样验收，严禁一次盲做多条。
2. **节奏与时长**：严控 **8–15 秒**（结尾干净品牌页 `1.0–1.2 秒`）；**第 0 帧即完整视觉奇观**，绝不从黑屏慢淡入；有配音时绝不允许画面静止超过 `0.5s`。
3. **业务强绑定**：3D 场景与动作直接演真实业务痛点与爽点（如额度爆红、自助秒发 vs +20 元人工包登、¥145 vs ¥39、原生直连不拼车），**不做无意义悬浮方块/抽象球**。
4. **品牌视觉基调**：暗黑工业粗野主义（Brutalist Industrial）——`#080807` 深黑、`#f3efe7` 米白、`#ff5500` / `#ff3300` 工业橙红、`#16e88a` 满血翠绿；强前景弱背景，正文不挂多余状态角标与左下角字幕框。
5. **9:16 抖音安全区**：分辨率 `1080×1920`，底部留空 `≥ 340px`，右侧留空 `≥ 150px`；核心价格/站名必须**正视大特写停留 ≥ 1.5 秒**（带 3%–5% 缓慢呼吸微推）。
6. **合规与离线安全**：严禁敏感词（翻墙/梯子/节点/买号/黑号/代充/加V 等）；字体 100% 用 macOS 本地字体，不依赖外网。

---

## 二、Blender 5.3.0 无头工程规范（防 API 踩坑）

- **执行命令**：`blender -b --factory-startup --python-exit-code 1 -P script.py -- <args>`（本机路径 `/opt/homebrew/bin/blender`，版本 `5.3.0`）。
- **Data API 优先**：优先用 `bpy.data`、`bmesh`、`mesh.attributes` 建模和装配；无头模式无 3D View，尽量少用 `bpy.ops`（不可避免时必须包 `with bpy.context.temp_override(object=ob, active_object=ob, selected_objects=[ob]):`）。
- **引擎与 Metal GPU**：
  - 引擎 ID 为 `CYCLES`（最终电影级光追：金属/玻璃/体积光/真实软影）、`BLENDER_EEVEE`（5.x 已从 `BLENDER_EEVEE_NEXT` 改回 `BLENDER_EEVEE`，适合快速预演与高能风格化，需开 `eevee.use_raytracing = True`）、`BLENDER_WORKBENCH`（白模秒出构图检查）。
  - macOS Cycles 开启 Metal GPU + 自适应采样 + 降噪：`adaptive_threshold = 0.02–0.05`、`use_denoising = True`、`denoising_input_passes = 'RGB_ALBEDO_NORMAL'`、`use_persistent_data = True`、`sample_clamp_indirect = 8.0`（杀噪点/萤火虫）。
- **色彩管理（全片统一）**：默认 `view_transform = 'AgX'` + `look = 'AgX - Punchy'`（或 `'AgX - Medium High Contrast'`）；用 `view_settings.exposure` 控整体曝光，不要无脑拉爆灯光瓦数。
- **5.x 动画 API**：`action.fcurves` 已移除！优先直接用 `ob.keyframe_insert(data_path, frame=f)` 自动建 Action/Slot/Channelbag；设置姿态前先 `scene.frame_set(f)`。
- **5.x 合成器 API（Compositor）**：已无 `CompositorNodeComposite`！建 `ng = bpy.data.node_groups.new("Comp", "CompositorNodeTree")`，赋给 `scene.compositing_node_group = ng`，创建 `NodeSocketColor` 输出并连到 `NodeGroupOutput`；常用节点链：`RLayers → Glare (FOG_GLOW, 高阈值克制强度) → Lens Distortion (极微) → Color Balance / Vignette → GroupOutput`。
- **帧序列优先**：动画渲染**先输出 PNG 序列**（`media_type` 须在 `file_format` 前设），再由 `ffmpeg` 合成 H.264 `yuv420p` 并混入音轨，防止中途中断丢全片。

---

## 三、9:16 电影级镜头语言与运镜配方

1. **摄影机命名与约束**：每个镜头用 `CAM_<Shot>` + 空物体 `EMPTY_Target_<Shot>`（挂 `TRACK_TO` 约束）分别做关键帧动画，运镜丝滑无万向节死锁；9:16 竖屏设 `cam.data.sensor_fit = 'HORIZONTAL'` 按窄边精确取景防裁切。
2. **真实焦段与景深（DoF）**：
   - `24–35mm`：宏大空间、长廊、建筑压迫感（尽量保持水平防垂直线歪斜）；
   - `50mm`：自然叙事、桌面/中景；
   - `85–135mm`：主角产品大特写、贴面微距扫镜、压缩空间感；
   - 开启 `cam.data.dof.use_dof = True`，`focus_object = target_empty`，真实尺标下 `f/2.8–5.6` 拉出高级虚化。
3. **全片至少 4 种镜头语法组合（拒绝单一视角转圈）**：
   - **超低仰拍建立（Low-Angle Hero Rise）**：第 0 帧即完整构图，大面积柔光扫过真实倒角棱线。
   - **贴面微距扫镜（Graze-Face Tour）**：85–100mm 长焦斜切 20° 掠过拉丝金属/机械结构/真实表面肌理。
   - **前景穿镜转场（Foreground Fly-Through）**：镜头直接穿过屏幕、闸门或前景遮挡无缝切入下一空间，不用廉价黑场淡入淡出。
   - **轨道环绕 / 爆炸解构（Orbit / Exploded Anatomy）**：3/4 俯仰角环绕展示多部件机械联动或分层拆解，动作时锁定焦点。
   - **急推重击 + 正视稳停（Crash-Zoom → Front Hold）**：先 6 帧微拉预备 → 8 帧急推落点 → 相机正视主体（倾角 < 8°）呼吸停留 `≥ 1.5s` 保证商业信息一秒读清。

---

## 四、建模、布光与商业大片运动 6 法则

- **告别积木感（建模铁律）**：所有硬表面物体必须加 `Bevel` 倒角修改器（`width > 0, segments >= 3`）+ `WeightedNormal` / 平滑着色，留真实分件缝隙与接触地面（严禁物体悬空或穿模）。
- **材质反差**：主色克制（2–3 种核心材质），靠**粗糙度对比**（磨砂混凝土 `0.75` vs 拉丝暗钛 `0.28` vs 阳极橙清漆 `0.22` vs 蓝宝石玻璃 `0.04`）和程序化 `Noise/Bump` 节点出真实细节，不用死黑（`Base Color` 暗色不低于 `0.02`）。
- **影棚与场景布光**：大面积柔光 `AREA` 灯（少而大，减少噪点与刺眼硬反光）+ 暖橙逆光轮廓灯（`Light Linking` 可单独只勾主角边缘不污染背景）+ 轻体积雾（`Principled Volume`, 极低密度 `0.008–0.02`）拉出空间纵深。
- **6 条运动语法**：① 前景即转场；② 一以贯之的主角/空间连贯性；③ 主/次/微三层动态重叠（绝不死定格）；④ 变速而非匀速（急进慢停、Bezier 曲线调手柄）；⑤ 关键转折前留 `0.15–0.22s` 静默气口再重击落帧；⑥ 每个动作必须产生清晰因果（cause → effect）。

---

## 五、五阶段制作与独立质检（Gauntlet QA）

1. **分镜与配音先行**：先定 4–5 幕分镜表 → 用 `video/scripts/mimo_tts.py`（`白桦`/`苏打`/`冰糖`/`茉莉`）合成配音并测精确时长 → 反推每幕精确帧号（`24/30/60fps`），生成含三段式拟音（`riser → impact → tail`）并标准化到 `-14 LUFS` 的音轨。
2. **先出静帧，再渲全片**：在 Blender 里先用 `-f <关键帧>` 渲 3–4 张低采样预览静帧检查构图/曝光/遮挡，过关后再整段输出 PNG 序列。
3. **合成交付**：用 `ffmpeg` 将 PNG 序列 + 音轨（及可选 Remotion 干净片尾落版）压制成 `1080×1920`、`h264`、`crf=16`、`yuv420p` 成片。
4. **交付前必跑 3 项客观验收**：
   - `ffprobe`：确认 `1080×1920`、`h264 + aac` 双流完整、时长达标；
   - `ffmpeg -vf "blackdetect=d=0.05:pix_th=0.08"`：正片 0 异常黑帧/NaN 闪烁；
   - `ffmpeg -af ebur128=framelog=quiet`：Integrated 响度落在 `-15.5 ~ -12.5 LUFS`、True Peak `≤ -1.0 dBTP`。
