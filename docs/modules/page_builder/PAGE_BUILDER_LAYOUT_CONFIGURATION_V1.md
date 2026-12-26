# PAGE BUILDER LAYOUT CONFIGURATION V1

## 1) Scope
Layout config ở 3 cấp:
- **Page**: default layout values.
- **Row**: outer + inner layout.
- **Cell**: khung chứa module hoặc nested layout + responsive span.

Module chỉ điều khiển trình diễn **bên trong** vùng Cell.
Nested row luôn bị giới hạn trong vùng khả dụng của cell cha.

## 2) Page layout schema (`layout.pageStyle`)
- `backgroundColor` (default `#f4f6f9`)
- `defaultContentWidthMode` (`full` | preset | `custom`)
- `defaultContentMaxWidth` (default `1280px`)
- `defaultContentAlign` (`left|center|right`, default `center`)
- `defaultRowGap` (default `0px`)
- `defaultHorizontalGutter` (default `16px`)
- `mobileHorizontalGutter` (default `12px`)

## 3) Row layout schema (`row.responsive` + `row.style`)
### Row Outer (`row.style`)
- background, margin, padding, border, radius...

### Row Inner (`row.responsive`)
- `widthMode`: `full|contained`
- `contentWidthMode`: `inherit-page|full|custom`
- `contentMaxWidth`
- `contentAlign`: `inherit-page|left|center|right`
- `gutterMode`: `inherit-page|custom`
- `horizontalGutter`
- `mobileHorizontalGutter`
- `cellGap`
- `verticalAlign`: `top|center|bottom|stretch`

## 4) Cell layout schema (`cell.responsive` + `cell.style`)
### Responsive span
- `desktopSpan` (1..12)
- `tabletSpan` (1..12)
- `mobileSpan` (1..12)

### Outer frame
- padding, background, border width/style/color, radius
- `shadowPreset`: `none|small|medium|large`
- `minHeight`
- `contentAlign`: `stretch|left|center|right`
- `contentVerticalAlign`: `stretch|top|center|bottom`

## 5) Inheritance rules
- Row với `inherit-page` đọc trực tiếp từ `layout.pageStyle`.
- Không sao chép cứng giá trị page xuống từng row.
- Row custom chỉ ảnh hưởng row đó.

## 6) Runtime rendering model
- `page-builder-row-outer`
  - `page-builder-row-inner-wrap`
    - `page-builder-row-inner`
      - `page-builder-row-grid` (12 columns)
        - `page-builder-cell` (span theo breakpoint)

## 7) Compatibility
- Page cũ không có cấu hình mới vẫn chạy:
  - row default `widthMode=full`, `contentWidthMode=inherit-page`
  - cell default span `12/12/12`
- Không đổi module instance ID, shared refs, action bindings.

## 8) Layout vs Module config
- Layout quyết định **không gian cấp cho module**.
- Module config quyết định module **hiển thị trong không gian đó**.
- Ví dụ: Row inner max-width 1280 + Cell span 12 + Slider width 100% ⇒ slider không vượt 1280 (trừ khi row/module cấu hình khác rõ ràng).

## 9) Nested layout
- Cell có thể có `cellType=layout` và chứa `rows[]` con.
- Row/cell config V1 được tái sử dụng ở mọi cấp.
- Grid của mỗi row là độc lập theo vùng chứa trực tiếp.
