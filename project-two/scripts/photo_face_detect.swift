import Foundation
import Vision
import Darwin

// One process handles the whole batch. Input and output are one JSON line per image.
while let line = readLine() {
    guard let data = line.data(using: .utf8),
          let input = try? JSONSerialization.jsonObject(with: data) as? [String: String],
          let path = input["path"] else {
        print("{\"error\":\"invalid input\"}")
        fflush(stdout)
        continue
    }
    let request = VNDetectFaceRectanglesRequest()
    do {
        try VNImageRequestHandler(url: URL(fileURLWithPath: path), options: [:]).perform([request])
        let faces = request.results ?? []
        let maxArea = faces.map { $0.boundingBox.width * $0.boundingBox.height }.max() ?? 0
        let maxConfidence = faces.map { $0.confidence }.max() ?? 0
        let result: [String: Any] = ["faces": faces.count, "maxArea": maxArea, "confidence": maxConfidence]
        let encoded = try JSONSerialization.data(withJSONObject: result)
        print(String(data: encoded, encoding: .utf8)!)
    } catch {
        let encoded = try! JSONSerialization.data(withJSONObject: ["error": "face detection failed"])
        print(String(data: encoded, encoding: .utf8)!)
    }
    fflush(stdout)
}
