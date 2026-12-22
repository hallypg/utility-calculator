import Foundation
import Photos
import Capacitor

/// Saves an invoice image to the Photos app, called from js/native.js.
/// Asks for add-only access, so the app can never see the user's other photos.
@objc(PhotosPlugin)
public class PhotosPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "PhotosPlugin"
    public let jsName = "Photos"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "saveImage", returnType: CAPPluginReturnPromise)
    ]

    @objc func saveImage(_ call: CAPPluginCall) {
        guard let base64 = call.getString("data"),
              let image = Data(base64Encoded: base64) else {
            call.reject("No image data was given")
            return
        }

        // iOS asks the user the first time only; afterwards it repeats their answer.
        PHPhotoLibrary.requestAuthorization(for: .addOnly) { status in
            guard status == .authorized || status == .limited else {
                call.reject("Photos access is off", "DENIED")
                return
            }

            // The PNG is stored as it is, rather than redrawn through UIImage.
            PHPhotoLibrary.shared().performChanges {
                let options = PHAssetResourceCreationOptions()
                options.originalFilename = call.getString("name")
                PHAssetCreationRequest.forAsset().addResource(with: .photo, data: image, options: options)
            } completionHandler: { saved, error in
                if saved {
                    call.resolve()
                } else {
                    call.reject(error?.localizedDescription ?? "Could not save to Photos", nil, error)
                }
            }
        }
    }
}
