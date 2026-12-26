# PAGE BUILDER IMAGE SLIDER MODULE V1

## Nguồn dữ liệu
- `inline`: danh sách slide nằm trong Module Instance.
- `shared`: tham chiếu Shared Content type `image-slider`.

## Dữ liệu mỗi slide
- `media` (ưu tiên file-asset reference)
- `imageUrl` (compatibility field)
- `title`, `alt`, `caption`
- `link`, `openInNewTab`

## Cấu hình trình diễn V1
- Khung: `width`, `maxWidth`, `align`, `aspectRatio`, `customAspectRatio`, `borderRadius`
- Ảnh: `objectFit`, `objectPosition`
- Hành vi: `autoplay`, `interval`, `loop`, `pauseOnHover`, `pauseOnFocus`
- Điều hướng: `showArrows`, `showDots`
- Điều khiển autoplay (overlay): `showPlayPauseButton`, `playPauseButtonSize`, `playPauseButtonOffset`, `playPausePlayingBgColor`, `playPausePausedBgColor`, `playPauseIconColor`
- Nội dung phủ: `showTitle`, `showCaption`, `overlayOpacity`, `titleColor`
- Hiệu ứng: `transition` (`slide|fade`)

## Runtime
- Không tạo timer khi chỉ có 1 ảnh.
- Hỗ trợ keyboard trái/phải và swipe cơ bản.
- Tôn trọng `prefers-reduced-motion` (tắt autoplay khi người dùng yêu cầu giảm chuyển động).
- Khi autoplay bật và có nhiều hơn 1 ảnh, luôn có nút Play/Pause truy cập được trong vùng ảnh (overlay góc phải dưới) để người dùng chủ động tạm dừng/tiếp tục.
