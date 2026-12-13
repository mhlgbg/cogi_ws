# Learning Object Authoring UX Redesign

## Phạm vi

Tài liệu này chỉ khảo sát và thiết kế UI/UX. Không thay đổi source code, schema, database, dữ liệu hoặc migration.

Mục tiêu:

- giảm dữ liệu kỹ thuật phải nhập khi tạo học liệu;
- Quick Create một bản nháp;
- chuyển người dùng trực tiếp sang trang biên tập;
- bổ sung nội dung, chương trình, phân loại và thiết lập theo từng bước;
- giữ nguyên các tính năng hiện có;
- không tạo `Learning Resource` mới và không làm trùng chức năng Question Bank, Assessment, Visual Asset hoặc Content Block.

## 1. Khảo sát hiện trạng

### 1.1. Learning Object schema

Nguồn: `cogi-admin/src/api/learning-object/content-types/learning-object/schema.json`.

| Trường | Bắt buộc schema | Nhận xét UI/UX |
|---|---:|---|
| `title` | Có | Trường cần người dùng nhập |
| `code` | Có | Kỹ thuật; nên sinh server-side |
| `slug` | Có | UID theo `title`; UI hiện cho phép để trống nhưng backend chưa bảo đảm sinh |
| `learningObjectStatus` | Có, mặc định `draft` | Nên luôn là `draft` khi Quick Create |
| `tenant` | Có | Phải lấy từ backend context, không cho client chọn |
| `description` | Không | Có thể tùy chọn trong Quick Create |
| `version` | Không | Ẩn khỏi Quick Create; mặc định đề xuất `1.0` hoặc `1` |
| `difficulty` | Không | Phân loại sau |
| `estimatedMinutes` | Không | Thiết lập sau |
| `learningObjectives` | Không | Nâng cao sau |
| `tags`, `metadata` | Không | Nâng cao sau |
| `subject`, `grade` | Không | Phân loại sau |
| `knowledgeNodes` | Không | Phân loại tenant sau |
| `skills`, `formulas`, `visualAssets`, `questions`, `prerequisites` | Không | Thêm sau |

Theo schema, Quick Create chỉ thực sự cần `title`; backend phải bổ sung các giá trị bắt buộc kỹ thuật.

### 1.2. Backend create hiện tại

Nguồn:

- `cogi-admin/src/api/learning-management/services/learning-management.ts`, hàm `sanitizeLearningObjectPayload`;
- `createLearningObject`;
- route `POST /learning-management/learning-objects`;
- controller `learning-management.createLearningObject`.

Sanitizer hiện tại:

- bắt buộc `code` qua `ensureRequiredText`;
- bắt buộc `title`;
- chuyển `slug` rỗng thành `null`;
- mặc định status `draft`;
- kiểm tra tenant cho Subject, Grade, Knowledge Node, prerequisite, skill, formula, visual asset và question;
- ghi `tenant` từ context backend.

Hạn chế với Quick Create:

- client vẫn phải nhập `code`;
- không có code/slug generator;
- UI yêu cầu `code` trước khi gọi API;
- sanitize nhận toàn bộ form, dù phần lớn quan hệ là rỗng;
- không có Quick Create API có ngữ nghĩa tạo bản nháp và khởi tạo nội dung đầu tiên trong một transaction.

`Learning Object` có `draftAndPublish: true` đồng thời có `learningObjectStatus`. Hiện tại API quản lý:

- không có endpoint publish/unpublish riêng;
- không có `publishedAt` trong response;
- UI cập nhật status tùy chỉnh thành `active`;
- `active` không đồng nghĩa rõ ràng với trạng thái publish của Strapi.

Đây là điểm chưa xác minh cần chốt trước khi triển khai nút Publish.

### 1.3. UI hiện tại

Nguồn: `cogi-framework/src/modules/learning-management/pages/LearningObjectManagementPage.jsx`.

Hiện có một component lớn quản lý:

- danh sách và filter;
- modal tạo/sửa Learning Object dài;
- modal Content Block;
- modal quản lý Question;
- Curriculum Mapping trong modal sửa;
- quick modal cho Subject, Grade, Knowledge Node, Skill, Formula, Visual Asset.

Modal tạo hiện yêu cầu hoặc hiển thị:

- code, title, slug, version;
- status;
- description;
- Subject, Grade;
- Knowledge Nodes;
- prerequisites;
- difficulty, estimatedMinutes;
- Skills, Formulas, Visual Assets;
- Learning Objectives JSON;
- Tags JSON.

Quick Create không nên tái sử dụng modal này.

### 1.4. Content Block hiện có

Nguồn: `cogi-admin/src/api/content-block/content-types/content-block/schema.json`.

Content Block đã hỗ trợ:

- `text`, `html`;
- `image`, `video`, `audio`;
- `question`;
- `formula`;
- `example`, `exercise`, `interactive`, `summary`;
- order;
- title, content, htmlContent, media, config;
- relation tới Question, Formula, Visual Asset;
- lifecycle `active/hidden/archived`.

API hiện có:

- list blocks theo Learning Object;
- create/update/delete;
- kiểm tra Learning Object và các resource thuộc tenant;
- sắp thứ tự bằng order.

UI hiện có:

- modal side-by-side: danh sách block và form sửa block;
- move up/down;
- file upload;
- chọn Formula, Question, Visual Asset;
- trường JSON `config`.

Điểm có thể tái sử dụng:

- toàn bộ API list/create/update/delete block;
- logic sắp thứ tự;
- tenant validation;
- chọn Question/Formula/Visual Asset;
- file upload;
- `SimpleHtmlEditor` đã được dùng trong Question editor và có thể dùng lại cho block HTML.

Điểm cần cải thiện UX:

- một form hiển thị đồng thời mọi trường của mọi loại block;
- Question trong form phụ thuộc `availableQuestions`, dễ rỗng nếu người dùng đi thẳng từ Content manager;
- JSON `config` không phù hợp cho luồng biên soạn phổ thông;
- media upload trực tiếp qua `/upload` khác dữ liệu Visual Asset/tenant storage hiện có và cần xác minh policy dùng chung.

### 1.5. Assessment hiện có

Assessment là thực thể độc lập, tenant-owned:

- `cogi-admin/src/api/assessment/content-types/assessment/schema.json`;
- có `draft/published/retired` ở Assessment Version;
- giao diện quản trị tại `cogi-framework/src/modules/assessments`.

Hiện Learning Object và Content Block không có relation trực tiếp tới Assessment. Nếu Quick Create cần kiểu `Assessment`, có ba phương án:

1. `interactive/config` JSON chứa reference: nhanh nhưng không có integrity, không được khuyến nghị.
2. Bổ sung `assessment` relation vào Content Block và type `assessment`: đúng mô hình tham chiếu, backend tối thiểu nhưng cần thay schema/migration.
3. Bổ sung `assessments` relation vào Learning Object: đơn giản ở top-level nhưng giảm khả năng sắp vị trí nội dung.

Khuyến nghị: Phase triển khai sau, dùng `Content Block.assessment`; Assessment vẫn là module độc lập và không bị sao chép.

## 2. Nguyên tắc UX đề xuất

### 2.1. Quick Create

Nút chính đổi thành:

```text
Tạo học liệu
```

Modal nhỏ:

1. **Tên học liệu** — bắt buộc.
2. **Kiểu khởi tạo** — tùy chọn hoặc bắt buộc nếu product muốn hành vi rõ:
   - Trống;
   - Văn bản/HTML;
   - Hình ảnh/video/tài liệu;
   - Câu hỏi;
   - Assessment;
   - Tạo từ Structured Node.
3. **Mô tả ngắn** — tùy chọn.
4. Nút `Tạo bản nháp và biên tập`.

Không hiển thị:

- code, slug, version;
- status;
- tenant;
- Subject, Grade;
- Knowledge Node, Structured Node;
- skills, tags, prerequisite;
- JSON fields.

Từ Structured Node:

- context của UI đã có node được chọn;
- Quick Create prefill title từ `keyCode/title`;
- gửi `structuredNodeRef` và purpose mặc định;
- Curriculum Link được tạo cùng transaction sau khi Learning Object tạo;
- Learning Object không bị ép node type hoặc nội dung.

### 2.2. Kiểu khởi tạo

“Kiểu khởi tạo” chỉ quyết định bản ghi ban đầu:

| Lựa chọn | Hành vi sau create |
|---|---|
| Trống | Không tạo block |
| Văn bản/HTML | Tạo một Content Block `text` hoặc `html` rỗng |
| Media | Tạo một block `image/video/audio` ở trạng thái `hidden` hoặc chưa hoàn chỉnh |
| Câu hỏi | Mở picker Question Bank, sau đó tạo block `question` hoặc attach relation |
| Assessment | Mở picker Assessment; cần `ContentBlock.assessment` |
| Từ Structured Node | Tạo Learning Object và curriculum link, sau đó mở editor |

Kiểu khởi tạo không được lưu thành loại cố định của Learning Object.

Người dùng có thể tiếp tục thêm mọi Content Block khác trong editor.

### 2.3. Sau Quick Create

Điều hướng đến trang editor:

```text
/learning/learning-objects/:documentId/edit
```

Không giữ toàn bộ chỉnh sửa trong modal. Danh sách vẫn dùng `/learning/learning-objects`.

Trang editor phải cho biết:

- title và status draft;
- code/slug chỉ hiển thị read-only;
- chế độ lưu tự động hoặc manual-save rõ ràng;
- ngày cập nhật;
- trạng thái chưa lưu;
- nút `Xem trước` và `Publish` trong header.

## 3. Cấu trúc trang biên tập

### Tab 1 — Nội dung

Mục đích: tạo và sắp thứ tự tài nguyên.

Tái sử dụng:

- Content Block CRUD;
- move up/down;
- Question picker;
- Visual Asset picker/upload;
- Formula picker;
- SimpleHtmlEditor.

Bổ sung UX:

- outline block bên trái;
- editor của block được chọn bên phải;
- nút `Thêm nội dung` mở menu theo loại;
- form động chỉ hiển thị trường phù hợp với block type;
- preview từng block;
- ẩn hoàn toàn JSON cho người dùng thông thường;
- hiển thị JSON `config` trong “Thiết lập nâng cao” nếu cần.

Ví dụ:

- `text` → editor text;
- `html` → SimpleHtmlEditor;
- `image/video/audio` → upload hoặc chọn Visual Asset;
- `question` → Question Bank picker;
- `formula` → Formula picker;
- `assessment` → Assessment/Version picker khi relation được bổ sung;
- `interactive` → component/config chuyên biệt, không yêu cầu nhập JSON thủ công.

### Tab 2 — Liên kết chương trình

Tái sử dụng curriculum mapping giai đoạn 1:

- tree picker;
- hierarchy/search;
- node status draft/active;
- purpose learn/practice/assess;
- archive/reattach link;
- reverse lookup.

Không yêu cầu chọn node để publish nếu nghiệp vụ chưa xác nhận.

### Tab 3 — Phân loại

Giữ các trường hiện có:

- Subject;
- Grade;
- Knowledge Node nhiều bản ghi;
- Skills;
- difficulty;
- tags;
- Learning Objectives ở dạng form/structured editor, không ưu tiên JSON raw.

Knowledge Node giữ độc lập với Structured Node.

### Tab 4 — Thiết lập nâng cao

- code;
- slug;
- version;
- estimatedMinutes;
- prerequisites;
- Formula/Visual Asset top-level nếu vẫn là legacy;
- metadata;
- archive;
- developer-only JSON và config.

Code, slug và version mặc định là read-only nhưng cho phép quyền chỉnh sửa có chủ đích nếu nghiệp vụ cần.

## 4. Luồng Quick Create → Edit → Publish

### A. Quick Create

1. Người dùng nhập title.
2. Chọn kiểu khởi tạo.
3. Nhập mô tả tùy chọn.
4. Submit.
5. Backend sinh code, slug, version và status draft.
6. Backend tạo block/reference ban đầu khi applicable.
7. Nếu xuất phát từ Structured Node, backend tạo mapping.
8. Trả `documentId`, `id`, code, slug và editor URL.
9. Frontend navigate sang editor.

### B. Edit

1. Người dùng chỉnh nội dung.
2. Lưu block.
3. Bổ sung curriculum links.
4. Bổ sung phân loại.
5. Bổ sung thiết lập nâng cao.
6. Preview.

Các tab không phụ thuộc nhau và có autosave theo entity riêng:

- title/description/status → Learning Object;
- block → Content Block;
- curriculum → mapping API;
- relations category → Learning Object update.

Không nên có nút “Lưu toàn bộ trang” gửi lại mọi relation rỗng và vô tình xóa dữ liệu.

### C. Publish

Trước khi publish cần một checklist có thể cấu hình:

- title không rỗng;
- ít nhất một nội dung nếu starter không phải metadata-only;
- code/slug hợp lệ;
- các reference đều còn tồn tại và thuộc tenant;
- không có block đang lỗi.

Không nên bắt buộc:

- Knowledge Node;
- Structured Node;
- Subject;
- Grade;
- Assessment;

Khi đạt, endpoint publish đề xuất:

```text
POST /learning-management/learning-objects/:ref/publish
```

Endpoint phải chốt rõ:

- đặt `learningObjectStatus=active`;
- xử lý Strapi draft/publish như thế nào;
- không tự publish tree/node;
- không tự tạo Learning Evidence;
- không tự suy luận đạt criterion.

## 5. Backend tối thiểu

### 5.1. Quick Create endpoint

Khuyến nghị:

```text
POST /learning-management/learning-objects/quick-create
```

Request:

```json
{
  "title": "Phân số và tính chất cơ bản",
  "description": "Tài liệu luyện nhận biết phân số",
  "starterType": "html",
  "structuredNode": "node-document-id",
  "purpose": "learn"
}
```

Response:

```json
{
  "data": {
    "id": 33,
    "documentId": "lo-document-id",
    "title": "Phân số và tính chất cơ bản",
    "code": "LO-20261122-8F3C2A",
    "slug": "phan-so-va-tinh-chat-co-ban",
    "version": "1.0",
    "learningObjectStatus": "draft",
    "editorPath": "/learning/learning-objects/lo-document-id/edit"
  }
}
```

Server-side:

- tenant từ context;
- code generator;
- slug generator collision-safe;
- draft default;
- version default;
- kiểm tra starterType enum;
- nếu structuredNode được gửi thì kiểm tra tree/node không archived và gọi curriculum attach trong cùng transaction;
- tạo starter block/reference trong cùng transaction;
- không nhận `tenant`, `learningObjectStatus`, `code` hoặc `slug` từ client trong Quick Create.

### 5.2. Code và slug

Code:

- đề xuất `LO-{tenantCode}-{yyyyMMdd}-{random6}`;
- schema hiện không unique, nhưng service nên retry nếu thêm unique tenant-code trong tương lai;
- không dùng `id` trong code vì chưa có trước khi insert.

Slug:

- sinh từ tiêu đề;
- chuẩn hóa tiếng Việt về ASCII;
- gắn suffix khi trùng;
- chỉ hiển thị read-only trong editor lần đầu;
- backend không truyền `null` cho UID required.

Version:

- chuỗi mặc định `1.0`;
- Quick Create không cho sửa.

### 5.3. API editor

Không nhất thiết tạo một endpoint mới hoàn chỉnh. Có thể tái sử dụng:

- `GET /learning-management/learning-objects/:id`;
- `GET /learning-management/learning-objects/:id/content-blocks`;
- Content Block CRUD;
- curriculum mapping APIs;
- update Learning Object.

Khuyến nghị chia update theo section để tránh gửi toàn bộ relation:

```text
PATCH /learning-management/learning-objects/:ref/profile
PATCH /learning-management/learning-objects/:ref/classification
PATCH /learning-management/learning-objects/:ref/settings
```

Nếu chưa muốn thêm route, frontend có thể gửi payload giữ toàn bộ relation hiện có. Tuy nhiên:

- GET detail phải được refetch trước save;
- service hiện sanitize các relation thành `[]` khi field thiếu vì `toRelationIdList(undefined)`;
- partial update nguy hiểm: update chỉ title có thể vô tình clear Knowledge Nodes, prerequisites, skills, formulas, visual assets hoặc questions.

Do đó section endpoints hoặc sửa sanitizer thành PATCH-aware là thay đổi backend tối thiểu quan trọng.

### 5.4. Publish và Assessment

Publish endpoint cần policy rõ về:

- `learningObjectStatus=active`;
- Strapi `draftAndPublish`;
- trạng thái Content Block hidden/archived;
- relation tới draft Question/Assessment.

Assessment starter cần một trong hai:

- Phase sau: thêm `assessment` relation và enum `assessment` vào Content Block;
- tạm thời không hiển thị lựa chọn Assessment trong Quick Create để tránh JSON config reference.

## 6. Frontend tối thiểu

### Files dự kiến

- `LearningObjectManagementPage.jsx`: chỉ danh sách, filter, Quick Create modal, điều hướng.
- `LearningObjectEditorPage.jsx`: trang mới, tabs Nội dung/Chương trình/Phân loại/Thiết lập.
- `learningManagementRoutes.js`: route editor.
- `learningObjectApi.js`: quick-create, section update và publish.
- component mới:
  - `LearningObjectQuickCreateModal.jsx`;
  - `ContentBlocksEditor.jsx`;
  - `CurriculumLinksPanel.jsx` (tách phần curriculum hiện có khỏi page/modal);
  - block-specific editors/pickers.

### Tương thích ngược

- Giữ route list hiện có.
- “Sửa” cho Learning Object cũ đổi thành mở editor page.
- Nếu cần fallback, giữ nút `Chỉnh sửa classic` bằng modal cũ một thời gian sau feature flag.
- Không migrate dữ liệu cũ.
- Editor phải đọc các field hiện có, kể cả JSON không chuẩn, và không tự ghi lại trường chưa chạm.
- Curriculum mapping hiện có vẫn đọc/ghi qua API đã triển khai.
- Content Block cũ có type không rõ hoặc config JSON vẫn hiển thị trong advanced/raw mode.
- Assessment và các starter mới chỉ là relation bổ sung, không đổi block cũ.

## 7. Điểm chưa xác minh từ code thực tế

1. `slug` được Strapi tự sinh hay không khi API gửi `null` cho UID required chưa được kiểm chứng bằng integration test.
2. `learningObjectStatus=active` có đồng thời set `publishedAt` hay không chưa được định nghĩa.
3. Không có quyền publish riêng; hiện cùng feature `learning.learning-object.manage` kiểm soát CRUD.
4. Upload media trong Content Block dùng plugin upload file, trong khi Visual Asset dùng `file` relation; policy tenant của upload trực tiếp chưa được đối chiếu đầy đủ.
5. Chưa có relation Assessment trong Content Block/Learning Object.
6. Chưa xác minh rule publish cho block/question/assessment draft.
7. Chưa có autosave/optimistic concurrency để chống mất sửa khi nhiều tab.
8. Chưa có preview rendering chung cho Learning Object.
9. Chưa xác minh route editor có muốn cùng tenant URL pattern hoặc documentId-only.

## 8. Tương thích Curriculum Mapping

Quick Create không yêu cầu chọn node.

Tạo từ Structured Node:

- chỉ prefill link;
- lưu purpose;
- node draft/active được phép theo rule Curriculum Mapping;
- node archived bị chặn;
- dùng API mapping hiện có;
- tạo Learning Object + mapping trong transaction để không orphan.

Editor tab Curriculum tái sử dụng:

- list curriculum trees;
- node browser;
- list/attach/archive links;
- reverse lookup;
- tenant isolation và `learning.learning-object.manage`.

Không sửa Structured Tree/Node từ trang tenant.

## 9. Phương án triển khai từng bước

### Bước 1 — Quick Create không thay schema

- Modal title + description.
- starter `blank` và `html`.
- backend Quick Create sinh code/slug/version/status.
- sau create navigate editor route.
- transaction chỉ Learning Object + Content Block.

Kiểm thử:

- title-only create;
- no Knowledge/Structured Node required;
- backend không nhận tenant;
- retry slug/code collision;
- draft-only.

### Bước 2 — Tách editor page

- route editor;
- tabs;
- chuyển UI “Sửa” sang editor;
- chuyển Content Block modal thành embedded tab;
- giữ classic edit nếu cần feature fallback.

Kiểm thử:

- Learning Object cũ mở được;
- không mất các relation;
- save từng section độc lập.

### Bước 3 — Curriculum và phân loại

- tách curriculum panel hiện có;
- tạo từ Structured Node;
- Knowledge Node và phân loại riêng tab.

Kiểm thử:

- Quick Create không yêu cầu node;
- link prefilled;
- reattach/archive không đổi nội dung node.

### Bước 4 — Starter resource

- media/question picker;
- Assessment picker sau khi Content Block có relation hợp lệ;
- ẩn raw config cho author.

### Bước 5 — Publish và preview

- định nghĩa trạng thái draft/publish;
- checklist;
- publish endpoint;
- preview renderer.

## 10. Khuyến nghị chốt

Phương án tối ưu, ít rủi ro:

1. Giữ schema Learning Object, bỏ hoàn toàn Learning Resource mới.
2. Quick Create chỉ `title`, `description`, `starterType`.
3. Backend sinh code/slug/version/tenant/status.
4. Tạo editor page riêng.
5. Content editor tái sử dụng Content Block APIs.
6. Curriculum, phân loại, advanced tách thành các tab.
7. Tạo từ Structured Node chỉ thêm prefilled mapping.
8. Không dùng JSON reference để fake Assessment.
9. Chốt publish semantics trước khi thêm nút Publish.
10. Section update thay cho gửi toàn bộ Learning Object form.
