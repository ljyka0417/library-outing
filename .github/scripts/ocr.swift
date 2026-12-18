// 사진 파일마다 한 줄씩: 크기, 평균 밝기, 화면에 보이는 글자.
//
// 쓰는 곳: .github/scripts/duo-shots.sh (GitHub 의 클라우드 맥).
// 찍은 사진을 내려받지 않아도 "앱 화면인지, 기기 홈 화면인지, 까만 화면인지" 알 수 있게 하려는 것이다.
//
//   swiftc -O ocr.swift -o ocr && ./ocr a.png b.png
//   ./ocr --light a.png b.png      ← 글자는 읽지 않고 "파일이름 밝기" 만 (빠르다)

import CoreGraphics
import Foundation
import ImageIO
import Vision

func load(_ path: String) -> CGImage? {
    let url = URL(fileURLWithPath: path) as CFURL
    guard let source = CGImageSourceCreateWithURL(url, nil) else { return nil }
    return CGImageSourceCreateImageAtIndex(source, 0, nil)
}

/// 0(까맘) ~ 255(하양). 못 재면 -1
func brightness(_ image: CGImage) -> Int {
    let w = 32
    let h = 32
    guard let ctx = CGContext(
        data: nil,
        width: w,
        height: h,
        bitsPerComponent: 8,
        bytesPerRow: w * 4,
        space: CGColorSpaceCreateDeviceRGB(),
        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    ) else { return -1 }
    ctx.draw(image, in: CGRect(x: 0, y: 0, width: w, height: h))
    guard let data = ctx.data else { return -1 }
    let p = data.bindMemory(to: UInt8.self, capacity: w * h * 4)
    var sum = 0
    for i in stride(from: 0, to: w * h * 4, by: 4) {
        sum += Int(p[i]) + Int(p[i + 1]) + Int(p[i + 2])
    }
    return sum / (w * h * 3)
}

/// 글자를 읽는다. 못 읽으면 nil 과 까닭
func recognize(_ image: CGImage, level: VNRequestTextRecognitionLevel, languages: [String]) -> (String?, String?) {
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = level
    request.recognitionLanguages = languages
    request.usesLanguageCorrection = false
    do {
        try VNImageRequestHandler(cgImage: image, options: [:]).perform([request])
    } catch {
        return (nil, error.localizedDescription)
    }
    let lines = (request.results ?? []).compactMap { $0.topCandidates(1).first?.string }
    return (lines.joined(separator: " | "), nil)
}

/// 한국어까지 읽어 보고, 안 되면 영어만, 그것도 안 되면 빠른 방식으로
func text(_ image: CGImage) -> String {
    let tries: [(VNRequestTextRecognitionLevel, [String], String)] = [
        (.accurate, ["ko-KR", "en-US"], ""),
        (.accurate, ["en-US"], "(영어만) "),
        (.fast, ["en-US"], "(빠른 방식, 영어만) "),
    ]
    var why = ""
    for (level, languages, label) in tries {
        let (found, problem) = recognize(image, level: level, languages: languages)
        if let found = found {
            return found.isEmpty ? "\(label)(글자 없음)" : "\(label)\(found)"
        }
        why = problem ?? ""
    }
    return "(글자 읽기 실패: \(why))"
}

var paths = Array(CommandLine.arguments.dropFirst())
let lightOnly = paths.first == "--light"
if lightOnly {
    paths.removeFirst()
}

for path in paths {
    let name = (path as NSString).lastPathComponent
    guard let image = load(path) else {
        print(lightOnly ? "\(name) -1" : "\(name): (사진을 못 읽음)")
        continue
    }
    if lightOnly {
        print("\(name) \(brightness(image))")
        continue
    }
    let seen = String(text(image).prefix(700))
    print("\(name) [\(image.width)x\(image.height), 밝기 \(brightness(image))/255] \(seen)")
}
