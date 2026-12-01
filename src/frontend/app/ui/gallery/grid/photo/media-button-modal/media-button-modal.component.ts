import {Component, HostListener, linkedSignal, type Signal, type WritableSignal, ChangeDetectionStrategy} from '@angular/core';
import {type MediaButtonModalData, MediaButtonModalService} from './media-button-modal.service';

import {FormsModule} from '@angular/forms';
import type {PhotoMetadata} from '../../../../../../../common/entities/PhotoDTO';
import type {VideoMetadata} from '../../../../../../../common/entities/VideoDTO';
import {type IClientMediaFields, type IMediaRequestBodyData} from '../../../../../../../common/entities/extension/IClientUIConfig';

@Component({
  selector: 'app-media-button-modal',
  templateUrl: './media-button-modal.component.html',
  styleUrls: ['./media-button-modal.component.css'],
  imports: [FormsModule],
  changeDetection: ChangeDetectionStrategy.Eager,
  standalone: true
})
export class MediaButtonModalComponent {
  readonly modalData: Signal<MediaButtonModalData | null>;
  /** Built anew for every dialog; the inputs edit it in place. */
  readonly formData: WritableSignal<IMediaRequestBodyData>;

  // the template shows the fields of the popup: initFormData() created these for them
  get formFields(): NonNullable<IMediaRequestBodyData['fields']> {
    return this.formData().fields!;
  }

  get formCustomFields(): NonNullable<IMediaRequestBodyData['customFields']> {
    return this.formData().customFields!;
  }

  constructor(private modalService: MediaButtonModalService) {
    this.modalData = this.modalService.modalData;
    this.formData = linkedSignal<IMediaRequestBodyData>(() => {
      const data = this.modalData();
      return data ? this.initFormData(data) : {};
    });
  }

  getFieldLabel(field: IClientMediaFields): string {
    const labels: Record<IClientMediaFields, string> = {
      title: $localize`Title`,
      caption: $localize`Caption`,
      cameraData: $localize`Camera Data`,
      positionData: $localize`Position Data`,
      faces: $localize`Faces`,
      size: $localize`Size`,
      creationDate: $localize`Creation Date`,
      creationDateOffset: $localize`Creation Date Offset`,
      bitRate: $localize`Bit Rate`,
      duration: $localize`Duration`,
      fileSize: $localize`File Size`,
      fps: $localize`FPS`,
      keywords: $localize`Keywords`
    };
    return labels[field] || field;
  }

  getFieldValue<Field extends IClientMediaFields>(field: Field): NonNullable<IMediaRequestBodyData['fields']>[Field];
  getFieldValue(field: IClientMediaFields): string | number {
    const modalData = this.modalData();
    if (!modalData) {
      return '';
    }

    const media = modalData.media;
    const metadata = media.media.metadata as PhotoMetadata & VideoMetadata;

    switch (field) {
      case 'title':
      case 'caption':
      case 'bitRate':
      case 'creationDate':
      case 'creationDateOffset':
      case 'duration':
      case 'fileSize':
      case 'fps':
        return metadata[field] || '';
      case 'cameraData':
      case 'positionData':
      case 'size':
        return JSON.stringify(metadata[field] || {});
      case 'faces':
      case 'keywords':
        return JSON.stringify(metadata[field] || []);
      default:
        return '';
    }
  }

  closeModal(): void {
    this.modalService.hideModal();
  }

  @HostListener('document:keydown', ['$event'])
  onKeyDown(event: KeyboardEvent): void {
    if (event.key === 'Escape' && this.modalData()?.visible) {
      this.closeModal();
    }
  }

  executeAction(): void {
    const modalData = this.modalData();
    const formData = this.formData();
    if (modalData && this.isFormValid()) {
      // save value to reuse in the next modal
      if (modalData.button?.popup?.customFields) {
        modalData.button.popup.customFields.forEach(field => {
          if (field.keepValue) {
            this.modalService.setValue(field.id, formData.customFields?.[field.id]);
          }
        });
      }
      this.modalService.executeButtonAction(
        modalData.button,
        modalData.media,
        formData
      ).catch(console.error);
    }
  }

  isFormValid(): boolean {
    const customFields = this.modalData()?.button?.popup?.customFields;
    if (!customFields) {
      return true;
    }

    // Check if all required custom fields are properly filled
    for (const field of customFields) {
      if (field.required) {
        const value = this.formData().customFields?.[field.id];

        // For boolean fields, required means it must be checked (true)
        if (field.type === 'boolean' && !value) {
          return false;
        }

        // For string fields, required means not empty
        if (field.type === 'string' && (typeof value !== 'string' || value.trim() === '')) {
          return false;
        }

        // For number fields, required means not null/undefined (0 is valid)
        if (field.type === 'number' && (value === null || value === undefined || value === '')) {
          return false;
        }
      }
    }

    return true;
  }

  private initFormData(modalData: MediaButtonModalData): IMediaRequestBodyData {
    const formData: IMediaRequestBodyData = {};
    if (modalData.button?.popup?.fields) {
      const fields: NonNullable<IMediaRequestBodyData['fields']> = {};
      formData.fields = fields;
      modalData.button.popup.fields.forEach(<Field extends IClientMediaFields>(field: Field) => {
        fields[field] = this.getFieldValue(field);
      });
    }
    if (modalData.button?.popup?.customFields) {
      const customFields: NonNullable<IMediaRequestBodyData['customFields']> = {};
      formData.customFields = customFields;
      modalData.button.popup.customFields.forEach(field => {
        // load last value if we should keep it
        const saved = this.modalService.getValue(field.id);
        if (field.keepValue && saved !== undefined) {
          customFields[field.id] = saved;
          return;
        }
        customFields[field.id] = field.defaultValue ?? this.getDefaultValueForType(field.type);
      });
    }
    return formData;
  }

  private getDefaultValueForType(type: 'string' | 'number' | 'boolean'): string | number | boolean {
    switch (type) {
      case 'string':
        return '';
      case 'number':
        return 0;
      case 'boolean':
        return false;
      default:
        return '';
    }
  }
}
